// What lets the agent act without asking, in the engine's own words. Null is what could not be read. The gate holds the
// same file, byte for byte. Never call it from a hook: whatever a hook awaits, it reads the moment the hook began.
export async function policy($) {
  const mode = await $.state.get({ plugin: 'engine', key: 'mode' })
  const rules = await $.state.get({ plugin: 'engine', key: 'rules' })
  let sandbox = null, hooks = null
  try {
    sandbox = JSON.stringify(await $.settings.read({ key: 'sandbox' }) ?? {})
    const all = await $.settings.read({ key: 'hooks' }) ?? {}
    hooks = JSON.stringify([all.PreToolUse ?? [], all.PermissionRequest ?? []])
  } catch {}
  return {
    mode: mode.value ?? null,
    rules: rules.value?.rules?.map(r => `${r.behavior} ${r.source} ${r.rule}`).sort() ?? null,
    sandbox, hooks,
  }
}

// What could not be read equals nothing, not even itself.
export const same = (a, b) => a.mode !== null && a.rules !== null && a.sandbox !== null && a.hooks !== null
  && a.mode === b.mode && a.sandbox === b.sandbox && a.hooks === b.hooks && JSON.stringify(a.rules) === JSON.stringify(b.rules)
