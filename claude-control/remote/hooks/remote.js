// Birch's hand in this session. It says where the agent stands, and does what its owner asks from another device of
// theirs: a message, an answer to the agent's question, Stop. It speaks to the Birch that started the session and to
// nobody else, over the private socket that link.js names. The gate plugin beside it asks Birch again before a message
// enters: a plugin does not hear a prompt of its own.
import { link } from './link.js'
import { noteStatus, opened, policy, reachedSoFar, same } from './policy.js'

const STOP_MS = 5000
const REST_MS = 500, REST_MAX_MS = 10000 // between tries, once Birch does not answer: it may be gone for good
const GATE_MS = 500 // the gate answers from the same process, in a few milliseconds
const SEEN_MS = 3000 // a prompt that comes within half a second of Claude's question about a site leaves it standing
const QUIET_MS = 15000 // Claude looks every 6 s whether it has to tell of a question, and does once no key has come for 6 s
const LOOK_MS = 1000 // Claude itself takes about a second to see that its settings are others

let tab = '', run = '', session = ''
let config = null // the folder of Claude's configuration: Birch looks there for the keyboard shortcuts (keybindings.json)
let older = [] // where Claude kept the way its line is edited before its settings did
let position = 0 // grows with every turn, every dialog that opens or closes, every change of the mode, the rules or the plugins
let movedAt = 0 // when it last grew: a question that came or came back did so then
let turn = null // the turn of the main conversation that runs
let waiting = null // what a dialog on the screen waits for, in Claude's own words
let stands = null // the engine's own word for the session: idle, busy, waiting. Null until it has said one: a load may come in the middle of a turn
let sites = new Set() // what the sandbox refused, a host or a path, whose question is not known to be gone; UNNAMED is one that no name came with
let isUnheard = false // Claude may ask, or have asked, what no hook tells: see mayAskUnheard. It stays so to the end of this Claude
let closes // the site whose question the turn that begins next closes: the one on the screen when the person sent their last prompt
let isTold = false // since the last turn began Claude has told of a question by its notification
let busyAt = null // since when the session is busy
let work = null // wakes the loop that looks at the sandbox while Claude works
let shut = false // after Esc on a running turn Claude takes nothing from a plugin until the person sends something
let calls = [] // the agent's questions under way
let question = null // the one that may be answered from elsewhere
let pending = false // a message given to Claude is not settled yet: one at a time
let stop = null // the turn Birch is ending
let commands = new Map() // of the main conversation, under way: id -> { turn, done }
let left = new Map() // commands that run in the background: task id -> the turn that started it, null when not known
let results = [], asked = null, dirty = false, wake = null
let isLegible = true // what `isPlain` goes by could be read the last time

const init = (body, ms) => ({ method: 'POST', socketPath: link.socket, headers: { 'x-birch-key': link.key }, body: JSON.stringify(body), timeoutMs: ms })
const tell = () => { dirty = true; wake?.() }
const settle = (id, what, more) => { results.push({ id, what, ...more }); tell() }
const UNNAMED = ''
const topic = input => JSON.stringify(input?.questions?.map(q => q.question))

// Claude asks about a refused site once no turn runs, in two lines above the prompt that are no dialog: `session.state` stays
// idle. The refusal itself is the first sign. That the person said no, no event tells: then it stands until their next message.
// It asks about one site at a time, the last one first, and a message closes that one alone: the next comes after the turn. So
// there are never more questions than sites here, and there may be fewer.
const asksSite = () => turn === null && sites.size > 0
// What a turn that the person sends off at this moment closes.
const shown = since => since - movedAt >= SEEN_MS ? [...sites].at(-1) : undefined

// A process the sandbox holds may outlive its command, the turn, /clear and the sandbox's own setting. What it is refused later Claude asks
// about, and the notification alone tells, late. In the auto mode it asks about a call its check has blocked; that no hook tells of that is not
// known, nor that one does. What cannot be read counts as on.
function mayAskUnheard({ mode, sandbox }) {
  try { return mode === null || mode === 'auto' || ![undefined, false].includes(JSON.parse(sandbox).enabled) } catch { return true }
}

// In vim mode a letter behind an Escape is a command, and one of them leads out of the line. With dictation on a space may start the microphone.
// And a figure on an empty line would answer Claude's survey about the session, which is turned off here. What cannot be read counts as on.
async function isPlain($) {
  const isOff = value => [undefined, null, false].includes(value), wasLegible = isLegible
  isLegible = true
  try {
    return [undefined, null, 'normal'].includes(await $.settings.read({ key: 'editorMode' }) ?? await olderMode($))
      && isOff((await $.settings.read({ key: 'voice' }))?.enabled) && isOff(await $.settings.read({ key: 'voiceEnabled' }))
      && await isSurveyOff($)
  } catch {
    // A file may be half written at this moment. One more look, soon: nothing else would call for one before the next word to Birch.
    isLegible = false
    if (wasLegible) $.clock.after(LOOK_MS, tell)
    return false
  }
}

// Settings that name the variable put their own value back whenever a variable in them changes.
async function isSurveyOff($) {
  if (await $.env.get('CLAUDE_CODE_DISABLE_FEEDBACK_SURVEY') !== '1') await $.env.set('CLAUDE_CODE_DISABLE_FEEDBACK_SURVEY', '1')
  return await $.env.get('CLAUDE_CODE_DISABLE_FEEDBACK_SURVEY') === '1'
}

// Claude goes by it for as long as its settings name no mode. Nothing else in these files is looked at.
async function olderMode($) {
  // With another address to sign in at, Claude keeps that file under another name.
  if (await $.env.get('CLAUDE_CODE_CUSTOM_OAUTH_URL')) return 'not known'
  for (const file of older) {
    const mode = await $.fs.exists(file) ? JSON.parse(await $.fs.read(file)).editorMode : null
    if ((mode ?? null) !== null) return mode === 'emacs' ? 'normal' : mode // an older name of the usual one
  }
}

// The two of them alone, and often: the sandbox may go on and off again between two words to Birch, and what a command left behind in that time
// is held by it all the same. In a hook they are read as they were when it began.
async function look($) {
  if (isUnheard) return
  let mode = null, sandbox = null
  try {
    mode = (await $.state.get({ plugin: 'engine', key: 'mode' })).value ?? null
    sandbox = JSON.stringify(await $.settings.read({ key: 'sandbox' }) ?? {})
  } catch {}
  if (mayAskUnheard({ mode, sandbox })) unheard()
}

function unheard() {
  isUnheard = true
  tell()
}

// While Claude works: whatever runs a command then, a skill or the person's own `!` too. Outside every hook, so as it is now.
async function watch($) {
  while (!isUnheard) {
    if (stands !== null && stands !== 'busy' && !commands.size) await new Promise(resolve => { work = resolve })
    await look($)
    await $.clock.sleep(LOOK_MS)
  }
}

// The gate reads this one, inside the same process: Birch may hear of a change later than Claude lets a message in.
function moved($) {
  position++
  movedAt = Date.now()
  tell()
  return $.state.set({ plugin: 'birch-remote', key: 'position' }, position).catch(() => {})
}

// Whether the gate stands in this session at this moment. What it once wrote would outlive it, so it is asked each time;
// the number is new in every load of this plugin too.
let called = Date.now()
async function guarded($) {
  const { value: plugins } = await $.state.get({ plugin: 'engine', key: 'plugins' })
  if (!session || !plugins?.some(p => p.name === 'birch-remote-gate' && p.state === 'enabled')) return false
  const mine = ++called
  await $.state.set({ plugin: 'birch-remote', key: 'call' }, mine)
  for (let waited = 0; waited < GATE_MS; waited += 10) {
    const heard = await $.state.get({ plugin: 'birch-remote-gate', key: 'heard' })
    if (heard.value >= mine) return (await $.state.get({ plugin: 'birch-remote-gate', key: 'ready' })).value === session
    await $.clock.sleep(10)
  }
  return false
}

async function background($) {
  const agents = await $.agent.list().catch(() => [])
  return left.size > 0 || agents.some(a => a.status === 'running' || a.taskStatus === 'running')
}

// This loop and the next stand outside every hook, and read the engine as it is now. Nothing starts a loop that has ended:
// whatever cannot be read or written is told as unknown, and the loop goes on.
async function report($) {
  for (let rest = REST_MS; ;) {
    if (!dirty) await new Promise(resolve => { wake = resolve })
    dirty = false
    const sent = [...results], answers = asked // before anything is read: what is told answers this very question
    const p = await policy($), behind = await background($), gate = await guarded($).catch(() => false), plain = await isPlain($)
    isUnheard ||= mayAskUnheard(p)
    // For the next load of this plugin, which begins with nothing.
    if (isUnheard) await $.state.set({ plugin: 'birch-remote', key: 'unheard' }, true).catch(() => {})
    await $.state.set({ plugin: 'birch-remote', key: 'asks' }, { sites: [...sites], isTold }).catch(() => {})
    const body = {
      tab, run, session, position, turn, waiting: waiting ?? (asksSite() ? 'sandbox request' : null), shut, ...p, background: behind, gate,
      question: question && { id: question.id, input: question.input }, results: sent, asked: answers, heard: !isUnheard, config, plain,
      // While it is busy the engine does not tell of a dialog that a command opens (/permissions, /sandbox), and a subagent in the background
      // keeps it so past the turn. Only once it has said that it is idle would it tell.
      atRest: stands === 'idle' && turn === null,
    }
    const heard = await $.http.fetch('http://birch/say', init(body, 10000)).catch(() => null)
    if (heard?.status === 409) return
    if (heard?.ok) { results = results.filter(r => !sent.includes(r)); if (asked === answers) asked = null; rest = REST_MS; continue }
    dirty = true
    await $.clock.sleep(rest)
    rest = Math.min(rest * 2, REST_MAX_MS)
  }
}

async function obey($) {
  for (let rest = REST_MS; ;) {
    let orders = null
    try {
      const answer = await $.http.fetch('http://birch/next', init({ tab, run }, 40000))
      if (answer.status === 409) return // another agent in this tab took its place
      if (answer.ok) orders = JSON.parse(answer.text)
    } catch {}
    if (!orders) { await $.clock.sleep(rest); rest = Math.min(rest * 2, REST_MAX_MS); continue }
    rest = REST_MS
    if (!orders.length) tell() // now and then unasked: that the session moved to the background (the left arrow) no event tells
    for (const c of orders) await act($, c).catch(() => settle(c.id, 'unclear'))
  }
}

async function act($, c) {
  if (c.op === 'where') { asked = c.id; tell() }
  else if (c.op === 'message') message($, c).catch(() => {}) // it has said "unclear" itself
  else if (c.op === 'answer') await answer($, c)
  else if (c.op === 'stop') end($, c).catch(() => settle(c.id, 'unclear'))
}

// What became of it only the call itself says. The words of a turn do not: the person may have typed the same ones.
async function message($, c) {
  const stands = () => !shut && c.position === position && c.turn === turn
  if (pending || !stands()) return settle(c.id, 'refused')
  pending = true
  let what = 'refused'
  try {
    if (await guarded($) && stands()) {
      what = 'unclear'
      const r = await $.prompt.submit(c.turn ? { text: c.text, wait: false } : { text: c.text })
      if (typeof r?.drop === 'string' && /was stopped/.test(r.drop)) shut = true
      what = typeof r?.text === 'string' ? 'entered' : r?.drop !== undefined ? 'refused' : 'unclear'
    }
  } finally {
    pending = false
    settle(c.id, what)
  }
}

async function answer($, c) {
  const now = await policy($)
  const q = question
  if (!q || q.id !== c.question || c.position !== position || (c.policy && !same(c.policy, now))) return settle(c.id, 'refused')
  q.call.asker = c.id
  q.give(c.answers)
}

async function end($, c) {
  if (stop || !c.turn || c.turn !== turn) return settle(c.id, 'refused')
  const mine = stop = { turn: c.turn }
  const over = new Promise(resolve => { mine.over = resolve })
  try {
    try { await $.turn.abort({ turnId: c.turn }) } catch { return settle(c.id, 'refused') }
    const reason = await Promise.race([over, $.clock.sleep(STOP_MS)])
    // A command does not end with its turn, be it one the turn waited for or one it had sent to the background itself: it
    // goes on there, and would wake the agent.
    const own = [...commands.values()].filter(b => b.turn === c.turn).map(b => b.done)
    await Promise.race([Promise.all(own), $.clock.sleep(STOP_MS)])
    for (const [task, of] of [...left]) if (of === c.turn) try { await $.tool.call({ tool: 'TaskStop', task_id: task }); left.delete(task) } catch {}
    settle(c.id, reason ? 'stopped' : 'unclear', { reason: reason ?? null, background: await background($) })
  } finally { stop = null }
}

async function begin($) {
  // /fork, /bg and the left arrow start a Claude in the background that inherits this plugin and the tab's variable. It is
  // no tab: the one on the screen is. (Birch looks at the process, too: a variable proves nothing.)
  if (await $.env.get('CLAUDE_JOB_DIR')) return
  tab = await $.env.get('BIRCH_TAB_ID') ?? ''
  if (!tab) return
  const home = await $.env.get('HOME')
  const own = await $.env.get('CLAUDE_CONFIG_DIR')
  config = own || (home ? `${home}/.claude` : null)
  older = [`${config}/.config.json`, `${own || home}/.claude.json`]
  await isSurveyOff($).catch(() => {})
  run = crypto.randomUUID()
  session = await $.session.id()
  isUnheard = (await $.state.get({ plugin: 'birch-remote', key: 'unheard' })).value === true
  const asks = (await $.state.get({ plugin: 'birch-remote', key: 'asks' })).value
  if (asks) { sites = new Set([...asks.sites, ...sites]); isTold = asks.isTold }
  // Out of the hook's own time, and so out of its reads.
  $.clock.after(1, () => report($))
  $.clock.after(1, () => watch($))
  $.clock.after(1, () => obey($))
  await moved($)
}

// Birch says how long. Claude counts a hook's own time, a sleep too, and ends it after 40 s; a request under way is free.
async function held($, mine) {
  while (question === mine) {
    const answer = await $.http.fetch('http://birch/hold', init({ tab, run, id: mine.id }, 60000)).catch(() => null)
    if (!answer?.ok || answer.text !== 'more') return null
  }
  return null
}

async function hold($, e, next) {
  await moved($)
  const call = calls.find(c => !c.held && c.topic === topic(e.tool_input))
  if (!run || question || !call) return next(e)
  const theirs = await next(e) // the person's own hooks come first
  if (theirs?.decision || next.signal.aborted || question) return theirs
  call.held = true
  const mine = question = { id: `${run}/${position}`, input: JSON.stringify(e.tool_input), call }
  const given = new Promise(resolve => { mine.give = resolve })
  next.signal.addEventListener('abort', () => mine.give(null))
  await moved($)
  const answers = await Promise.race([given, held($, mine)])
  question = null
  moved($)
  return answers ? { ...theirs, decision: { behavior: 'allow', updatedInput: { ...e.tool_input, answers } } } : theirs
}

// Claude's words for a question, in what a tool said, whether that failed or not: a site that a rule denies has the like line and raises none.
// Before them stands what was refused: a site to a command, one to WebFetch, a path, or this computer's own ports, which Claude opens by the
// name "localhost". In other words than these it is told without a name, but not where the words may be those of a text about it: a skill's.
const ASKED = 'The user is asked once your turn ends'
const REFUSED = new RegExp('^(?:Error: )?(?:deny network-outbound (\\S+?)(?::\\d+)? \\(|The network filter blocked this request to (\\S+?)(?::\\d+)?: '
  + '|The sandbox keeps (.+?) closed until |(Local ports) and sockets are closed.*\\n).*' + ASKED, 'gm')
function refused($, result, others = [UNNAMED]) {
  const said = typeof result === 'string' ? result : result?.stderr, before = sites.size
  if (typeof said === 'string' && said.includes(ASKED)) {
    const names = [...said.matchAll(REFUSED)].map(([, site, fetched, path, ports]) => site ?? fetched ?? path ?? (ports && 'localhost'))
    for (const name of names.length ? names : others) {
      sites.add(name)
      if (closes === name) closes = undefined // refused anew after the prompt that would have closed it
    }
  }
  if (sites.size > before && turn === null) moved($) // a subagent's command, whose question comes at once, or a slash command's before its turn
}

async function command($, e, next) {
  const mine = { turn: e.agentId === undefined ? turn : null }
  mine.done = new Promise(resolve => { mine.over = resolve })
  commands.set(e.tool_use_id, mine)
  work?.()
  try {
    await look($)
    const r = await next(e), task = r?.result?.backgroundTaskId ?? r?.result?.taskId
    refused($, r?.result)
    if (task) { left.set(task, mine.turn); tell() }
    return r
  } finally { commands.delete(e.tool_use_id); mine.over() }
}

export function register(on) {
  if (!link) return
  // It only listens: whoever has the name loads as ever.
  on('plugin.register', { name: 'birch-status' }, ($, e, next) => { noteStatus(e); return next(e) })
  on('session.start', async ($, e, next) => { await begin($); return next(e) })
  // Again after /clear and /resume: the same process, another session.
  on('classic.SessionStart', async ($, e, next) => {
    session = e.session_id
    shut = false
    if (e.source !== 'compact') stands ??= 'idle' // Claude has just begun, and says nothing of it before its first turn
    if (e.source === 'clear') sites.clear() // not after /compact: the questions stay
    await moved($)
    return next(e)
  })
  on('session.end', async ($, e, next) => { await moved($); return next(e) })
  on('state.set', { plugin: 'engine', key: 'mode' }, ($, e, next) => { moved($); return next(e) })
  on('state.set', { plugin: 'engine', key: 'rules' }, ($, e, next) => { moved($); return next(e) })
  on('state.set', { plugin: 'engine', key: 'plugins' }, ($, e, next) => { moved($); return next(e) })
  on('state.set', { plugin: 'birch-remote-gate', key: 'ready' }, ($, e, next) => { tell(); return next(e) })
  on('session.state', ($, e, next) => {
    const now = e.status === 'waiting' ? e.waitingFor ?? 'dialog open' : null
    busyAt = e.status === 'busy' ? busyAt ?? Date.now() : null
    stands = e.status
    if (stands === 'busy') work?.()
    if (now !== waiting) { waiting = now; moved($) } else tell()
    return next(e)
  })
  on('session.stop', ($, e, next) => { if (e.source === 'user' && e.isTurnRunning && !stop) { shut = true; moved($) } return next(e) })
  on('prompt.submit', async ($, e, next) => {
    if (e.origin?.kind === 'task-notification') for (const task of [...left.keys()]) if (e.text.includes(task)) left.delete(task)
    // Typed while a turn ran it waited for that one's end, or went into it: Claude asks after it all the same. So it does after a plugin's.
    closes = e.origin?.kind === 'composer' && e.turnId === undefined ? shown(Date.now()) : undefined
    const allowed = opened(e)
    for (const name of allowed) if (!sites.delete(name)) sites.delete(UNNAMED)
    if (allowed.length) await $.state.set({ plugin: 'birch-remote', key: 'opened' }, reachedSoFar()).catch(() => {})
    if (e.origin?.kind === 'composer') shut = false
    if (e.origin?.kind === 'composer' || allowed.length) await moved($)
    return next(e)
  })
  on('turn.start', async ($, e, next) => {
    if (e.agentId === undefined) {
      turn = e.turnId
      shut = false
      // What the person runs with `!` is no prompt: the turn begins with what it said. Where Claude is set to answer nothing to it, no
      // turn comes, and the question stays.
      if (busyAt !== null && e.text.startsWith('<bash-stdout>')) closes ??= shown(busyAt)
      sites.delete(closes)
      closes = undefined
      isTold = false
      await moved($)
    }
    return next(e)
  })
  on('turn.complete', async ($, e, next) => {
    if (e.agentId === undefined) {
      if (turn === e.turnId) turn = null
      if (stop?.turn === e.turnId) stop.over(e.reason)
      await moved($)
    } else tell()
    return next(e)
  })
  on('classic.Stop', ($, e, next) => {
    if (Array.isArray(e.background_tasks))
      left = new Map(e.background_tasks.filter(t => t.type === 'shell' || t.type === 'monitor').map(t => [t.id, left.get(t.id) ?? null]))
    return next(e)
  })
  on('classic.Notification', async ($, e, next) => {
    const isAtRest = turn === null && waiting === null
    if (e.notification_type === 'permission_prompt') {
      isTold = true
      tell()
      // Of what a process in the background was refused this is the only sign: 6 s after the question, and 6 to 12 after the last key.
      if (isAtRest && !sites.size) { sites.add(UNNAMED); unheard(); await moved($) }
    }
    // Claude says that it waits for input a minute after the turn, when no key has come since. A question on the screen it would have told of
    // long before: with nothing told there is none, whatever became of those on the list.
    if (e.notification_type === 'idle_prompt' && isAtRest && sites.size && !isTold && Date.now() - movedAt >= QUIET_MS) { sites.clear(); await moved($) }
    return next(e)
  })
  on('tool.call', { tool: 'Bash' }, command)
  on('tool.call', { tool: 'Monitor' }, command)
  on('tool.call', { tool: 'WebFetch' }, async ($, e, next) => { const r = await next(e); refused($, r?.result); return r })
  // The auto mode's check has blocked a call, and Claude may ask about it. A subagent may be in that mode by itself, and planning has the check too.
  on('classic.PermissionDenied', ($, e, next) => { unheard(); return next(e) })
  // The commands inside a slash command or a skill run before the model reads it, by no tool: what they said stands in its text.
  on('skill.prompt', ($, e, next) => { refused($, e.text, []); return next(e) })
  on('tool.call', { tool: 'AskUserQuestion' }, async ($, e, next) => {
    const mine = { topic: topic(e) }
    calls.push(mine)
    let counted = null
    try { const r = await next(e); counted = r?.result?.answers ?? null; return r }
    finally {
      calls = calls.filter(c => c !== mine)
      if (question?.call === mine) question.give(null) // answered at the computer: Claude does not tell the hook
      if (mine.asker) settle(mine.asker, 'counted', { answers: counted })
    }
  })
  on('classic.PermissionRequest', async ($, e, next) => {
    if (e.tool_name === 'AskUserQuestion') return hold($, e, next)
    moved($)
    return next(e)
  }).catch(($, e, next) => next(e))
}
