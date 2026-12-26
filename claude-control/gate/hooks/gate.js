// The gate. A message birch-remote gave to Claude waits until Claude takes it up; this hook then asks Birch whether it
// may still enter. Only "yes" lets it in: silence, an error and any other word drop it, and birch-remote hears so.
import { link } from './link.js'
import { noteStatus, opened, policy, same } from './policy.js'

const YES_MS = 2000

let tab = '', session = '', asks = [], call = null, wake = null

// What stands at this moment. A loop reads it: in the hook itself every read shows the moment the hook began. Nothing starts
// that loop again, so no error may end it: what it could not read is null, and Birch lets nothing in on that.
const now = () => new Promise(resolve => { asks.push(resolve); wake?.() })

async function read($) {
  for (;;) {
    if (!asks.length && call === null) await new Promise(resolve => { wake = resolve })
    if (call !== null) {
      const heard = call
      call = null
      await $.state.set({ plugin: 'birch-remote-gate', key: 'heard' }, heard).catch(() => {}) // then birch-remote sends no message
    }
    if (!asks.length) continue
    const these = asks
    asks = []
    const seen = await policy($)
    const position = await $.state.get({ plugin: 'birch-remote', key: 'position' }).catch(() => null)
    seen.position = position?.value ?? null
    for (const answer of these) answer(seen)
  }
}

function stand($, id) {
  session = id
  return $.state.set({ plugin: 'birch-remote-gate', key: 'ready' }, id)
}

export function register(on) {
  if (!link) return
  // It only listens: whoever has the name loads as ever.
  on('plugin.register', { name: 'birch-status' }, ($, e, next) => { noteStatus(e); return next(e) })
  on('session.start', async ($, e, next) => {
    // A copy of the session that Claude runs in the background carries the tab's variable too, and is no tab.
    tab = await $.env.get('CLAUDE_JOB_DIR') ? '' : await $.env.get('BIRCH_TAB_ID') ?? ''
    $.clock.after(1, () => read($))
    await stand($, await $.session.id())
    return next(e)
  })
  on('classic.SessionStart', async ($, e, next) => { await stand($, e.session_id); return next(e) })
  // birch-remote asks before each message whether somebody stands here: whatever this plugin wrote outlives it.
  on('state.set', { plugin: 'birch-remote', key: 'call' }, ($, e, next) => { call = e.value; wake?.(); return next(e) })
  on('prompt.submit', async ($, e, next) => {
    opened(e)
    if (e.origin?.kind !== 'plugin' || e.origin.name !== 'birch-remote') return next(e)
    if (!tab) return { drop: 'this session is no tab of Birch' }
    const before = await now()
    const answer = await $.http.fetch('http://birch/gate', {
      method: 'POST', socketPath: link.socket, headers: { 'x-birch-key': link.key }, timeoutMs: YES_MS,
      body: JSON.stringify({ tab, session, text: e.text, turn: e.turnId ?? null, ...before }),
    })
    const word = answer.ok ? answer.text : ''
    // "yes, in any mode": the person let Birch write to an agent that asks nobody, and there is nothing freer than that.
    if (word !== 'yes' && word !== 'yes, in any mode') return { drop: 'Birch did not let the message in' }
    const after = await now()
    return after.position === before.position && (word !== 'yes' || same(after, before)) ? next(e) : { drop: 'something changed at the computer' }
  }).catch(($, e, next) => next.called ? next(e) : { drop: 'Birch did not answer' })
}
