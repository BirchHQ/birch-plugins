// Birch's hand in this session. It says where the agent stands, and does what its owner asks from another device of
// theirs: a message, an answer to the agent's question, Stop. It speaks to the Birch that started the session and to
// nobody else, over the private socket that link.js names. The gate plugin beside it asks Birch again before a message
// enters: a plugin does not hear a prompt of its own.
import { link } from './link.js'
import { policy, same } from './policy.js'

const STOP_MS = 5000
const REST_MS = 500, REST_MAX_MS = 10000 // between tries, once Birch does not answer: it may be gone for good

let tab = '', run = '', session = ''
let position = 0 // grows with every turn, every dialog that opens or closes, every change of the mode or the rules
let turn = null // the turn of the main conversation that runs
let waiting = null // what a dialog on the screen waits for, in Claude's own words
let shut = false // after Esc on a running turn Claude takes nothing from a plugin until the person sends something
let calls = [] // the agent's questions under way
let question = null // the one that may be answered from elsewhere
let pending = null // the one message given to Claude and not settled yet
let stop = null // the turn Birch is ending
let bash = new Map() // commands of the main conversation under way: id -> { turn, done }
let left = new Set() // what runs in the background, by task id
let results = [], asked = null, dirty = false, wake = null

const init = (body, ms) => ({ method: 'POST', socketPath: link.socket, headers: { 'x-birch-key': link.key }, body: JSON.stringify(body), timeoutMs: ms })
const tell = () => { dirty = true; wake?.() }
const settle = (id, what, more) => { results.push({ id, what, ...more }); tell() }
const topic = input => JSON.stringify(input?.questions?.map(q => q.question))

// The gate reads this one, inside the same process: Birch may hear of a change later than Claude lets a message in.
function moved($) {
  position++
  tell()
  return $.state.set({ plugin: 'birch-remote', key: 'position' }, position).catch(() => {})
}

async function background($) {
  const agents = await $.agent.list().catch(() => [])
  return left.size > 0 || agents.some(a => a.status === 'running' || a.taskStatus === 'running')
}

// This loop and the next stand outside every hook, and read the engine as it is now.
async function report($) {
  for (let rest = REST_MS; ;) {
    if (!dirty) await new Promise(resolve => { wake = resolve })
    dirty = false
    const sent = [...results], answers = asked // before anything is read: what is told answers this very question
    const p = await policy($), behind = await background($)
    const gate = await $.state.get({ plugin: 'birch-remote-gate', key: 'ready' })
    const body = {
      tab, run, session, position, turn, waiting, shut, ...p, background: behind, gate: session !== '' && gate.value === session,
      question: question && { id: question.id, input: question.input }, results: sent, asked: answers,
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
    let commands = null
    try {
      const answer = await $.http.fetch('http://birch/next', init({ tab, run }, 40000))
      if (answer.status === 409) return // another agent in this tab took its place
      if (answer.ok) commands = JSON.parse(answer.text)
    } catch {}
    if (!commands) { await $.clock.sleep(rest); rest = Math.min(rest * 2, REST_MAX_MS); continue }
    rest = REST_MS
    for (const c of commands) await act($, c).catch(() => settle(c.id, 'unclear'))
  }
}

async function act($, c) {
  if (c.op === 'where') { asked = c.id; tell() }
  else if (c.op === 'message') message($, c)
  else if (c.op === 'answer') await answer($, c)
  else if (c.op === 'stop') end($, c).catch(() => settle(c.id, 'unclear'))
}

function message($, c) {
  if (pending || shut || c.position !== position || c.turn !== turn) return settle(c.id, 'refused')
  const mine = pending = { id: c.id, text: c.text, entered: false }
  const over = what => { if (pending === mine) pending = null; if (mine.entered) tell(); else settle(mine.id, what) }
  $.prompt.submit(c.turn ? { text: c.text, wait: false } : { text: c.text }).then(
    r => {
      if (typeof r?.drop === 'string' && /was stopped/.test(r.drop)) shut = true
      over(typeof r?.text === 'string' ? 'entered' : r?.drop !== undefined ? 'refused' : 'unclear')
    },
    () => over('unclear'))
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
  const mine = stop = { turn: c.turn, moved: [] }
  const over = new Promise(resolve => { mine.over = resolve })
  try {
    try { await $.turn.abort({ turnId: c.turn }) } catch { return settle(c.id, 'refused') }
    const reason = await Promise.race([over, $.clock.sleep(STOP_MS)])
    // A command the turn was running does not end with it: it goes on in the background, and would wake the agent.
    const own = [...bash.values()].filter(b => b.turn === c.turn).map(b => b.done)
    await Promise.race([Promise.all(own), $.clock.sleep(STOP_MS)])
    for (const task of mine.moved) try { await $.tool.call({ tool: 'TaskStop', task_id: task }); left.delete(task) } catch {}
    settle(c.id, reason ? 'stopped' : 'unclear', { reason: reason ?? null, background: await background($) })
  } finally { stop = null }
}

async function begin($) {
  tab = await $.env.get('BIRCH_TAB_ID') ?? ''
  if (!tab) return
  run = crypto.randomUUID()
  session = await $.session.id()
  // Out of the hook's own time, and so out of its reads.
  $.clock.after(1, () => report($))
  $.clock.after(1, () => obey($))
  await moved($)
}

// Birch says how long. Claude counts a hook's own time, a sleep too, and ends it after 40 s; a request under way is free.
async function held($, id) {
  for (;;) {
    const answer = await $.http.fetch('http://birch/hold', init({ tab, run, id }, 60000)).catch(() => null)
    if (!answer?.ok || answer.text !== 'more') return null
  }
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
  const answers = await Promise.race([given, held($, mine.id)])
  question = null
  moved($)
  return answers ? { ...theirs, decision: { behavior: 'allow', updatedInput: { ...e.tool_input, answers } } } : theirs
}

export function register(on) {
  if (!link) return
  on('session.start', async ($, e, next) => { await begin($); return next(e) })
  // Again after /clear and /resume: the same process, another session.
  on('classic.SessionStart', async ($, e, next) => { session = e.session_id; shut = false; await moved($); return next(e) })
  on('session.end', async ($, e, next) => { await moved($); return next(e) })
  on('state.set', { plugin: 'engine', key: 'mode' }, ($, e, next) => { moved($); return next(e) })
  on('state.set', { plugin: 'engine', key: 'rules' }, ($, e, next) => { moved($); return next(e) })
  on('session.state', ($, e, next) => {
    const now = e.status === 'waiting' ? e.waitingFor ?? 'dialog open' : null
    if (now !== waiting) { waiting = now; moved($) } else tell()
    return next(e)
  })
  on('session.stop', ($, e, next) => { if (e.source === 'user' && e.isTurnRunning && !stop) { shut = true; moved($) } return next(e) })
  on('prompt.submit', async ($, e, next) => {
    if (e.origin?.kind === 'task-notification') for (const task of left) if (e.text.includes(task)) left.delete(task)
    if (e.origin?.kind === 'composer') { shut = false; await moved($) }
    return next(e)
  })
  on('turn.start', async ($, e, next) => {
    if (e.agentId === undefined) {
      turn = e.turnId
      shut = false
      if (pending && !pending.entered && e.text.includes(pending.text)) { pending.entered = true; settle(pending.id, 'entered') }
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
  on('classic.Stop', ($, e, next) => { if (Array.isArray(e.background_tasks)) left = new Set(e.background_tasks.filter(t => t.type === 'shell').map(t => t.id)); return next(e) })
  on('tool.call', { tool: 'Bash' }, async ($, e, next) => {
    const mine = { turn: e.agentId === undefined ? turn : null }
    mine.done = new Promise(resolve => { mine.over = resolve })
    bash.set(e.tool_use_id, mine)
    try {
      const r = await next(e), task = r?.result?.backgroundTaskId
      if (task) {
        left.add(task)
        if (r.result.backgroundedByTurnAbort && stop && mine.turn === stop.turn) stop.moved.push(task)
        tell()
      }
      return r
    } finally { bash.delete(e.tool_use_id); mine.over() }
  })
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
