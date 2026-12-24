// The gate. A message birch-remote gave to Claude waits until Claude takes it up; this hook then asks Birch whether it
// may still enter. Only "yes" lets it in: silence, an error and any other word drop it, and birch-remote hears so.
import { link } from './link.js'

const YES_MS = 2000

let tab = '', session = '', asks = [], wake = null

// What stands at this moment. A loop reads it: in the hook itself every read shows the moment the hook began.
const now = () => new Promise(resolve => { asks.push(resolve); wake?.() })

async function read($) {
  for (;;) {
    if (!asks.length) await new Promise(resolve => { wake = resolve })
    const these = asks
    asks = []
    const mode = await $.state.get({ plugin: 'engine', key: 'mode' })
    const rules = await $.state.get({ plugin: 'engine', key: 'rules' })
    const position = await $.state.get({ plugin: 'birch-remote', key: 'position' })
    const seen = {
      position: position.value ?? null, mode: mode.value ?? null,
      rules: rules.value?.rules?.map(r => `${r.behavior} ${r.source} ${r.rule}`).sort() ?? null,
    }
    for (const answer of these) answer(seen)
  }
}

export function register(on) {
  if (!link) return
  on('session.start', async ($, e, next) => {
    if (!tab) { tab = await $.env.get('BIRCH_TAB_ID') ?? ''; $.clock.after(1, () => read($)) }
    session = e.sessionId
    await $.state.set({ plugin: 'birch-remote-gate', key: 'ready' }, session)
    return next(e)
  })
  on('prompt.submit', async ($, e, next) => {
    if (e.origin?.kind !== 'plugin' || e.origin.name !== 'birch-remote') return next(e)
    const before = await now()
    const answer = await $.http.fetch('http://birch/gate', {
      method: 'POST', socketPath: link.socket, headers: { 'x-birch-key': link.key }, timeoutMs: YES_MS,
      body: JSON.stringify({ tab, session, text: e.text, turn: e.turnId ?? null, ...before }),
    })
    const word = answer.ok ? answer.text : ''
    // "yes, in any mode": the person let Birch write to an agent that asks nobody, and there is nothing freer than that.
    if (word !== 'yes' && word !== 'yes, in any mode') return { drop: 'Birch did not let the message in' }
    const after = await now()
    const kept = after.position === before.position
      && (word !== 'yes' || (after.mode !== null && after.rules !== null && JSON.stringify(after) === JSON.stringify(before)))
    return kept ? next(e) : { drop: 'something changed at the computer' }
  }).catch(($, e, next) => next.called ? next(e) : { drop: 'Birch did not answer' })
}
