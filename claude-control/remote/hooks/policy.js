// What lets the agent act without asking, in the engine's own words. Null is what could not be read. The gate holds the
// same file, byte for byte. Never call it from a hook: whatever a hook awaits, it reads the moment the hook began.
export async function policy($) {
  const mode = await $.state.get({ plugin: 'engine', key: 'mode' })
  const rules = await $.state.get({ plugin: 'engine', key: 'rules' })
  // The settings do not name the hooks a plugin brings: who is loaded is all that can be told of those.
  const plugins = await $.state.get({ plugin: 'engine', key: 'plugins' })
  let sandbox = null, hooks = null
  try {
    sandbox = JSON.stringify(await $.settings.read({ key: 'sandbox' }) ?? {})
    const all = await $.settings.read({ key: 'hooks' }) ?? {}
    hooks = JSON.stringify([all.PreToolUse ?? [], all.PermissionRequest ?? []])
  } catch {}
  return {
    mode: mode.value ?? null,
    rules: rules.value?.rules?.map(r => `${r.behavior} ${r.source} ${r.rule}`).sort() ?? null,
    plugins: plugins.value?.filter(p => p.scope !== 'builtin').map(p => `${p.state} ${p.scope} ${p.name}`).sort() ?? null,
    sandbox, hooks,
  }
}

// What could not be read equals nothing, not even itself.
const alike = (one, other) => one !== null && JSON.stringify(one) === JSON.stringify(other)
export const same = (a, b) => ['mode', 'rules', 'plugins', 'sandbox', 'hooks'].every(part => alike(a[part], b[part]))
