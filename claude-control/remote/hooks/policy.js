// In characters, all of it together. Claude sends 4 MiB in a request and no more: a policy that did not go would leave Birch
// with the one before it, so what is longer counts as not read.
const MOST = 1 << 19

const PARTS = ['mode', 'rules', 'plugins', 'sandbox', 'hooks', 'folders', 'origins', 'status']
const unread = () => Object.fromEntries(PARTS.map(part => [part, null]))

// Every plugin called `birch-status` as the engine read it off its folder on loading it: which folder, and all it brings. A name
// anybody may take; that it brings nothing but Birch's own hooks is what the engine found, not what the plugin says.
const loaded = new Set()
export function noteStatus(plugin) {
  loaded.add(JSON.stringify({ root: plugin.root, provides: plugin.provides, unread: plugin.unread }))
}

// The sites and the paths somebody at the computer let the sandbox's commands reach. For the session alone no rule says so and the
// settings do not either: only the prompt with which Claude then goes on by itself. A site is told as the rule it is when it is allowed
// for good; for a path the word is Birch's own. birch-remote keeps them in its state: a new load of a plugin begins with none.
const reached = new Set()
export function reachedSoFar() {
  return [...reached]
}
export function opened(prompt) {
  if (prompt.origin?.kind !== 'auto-continuation') return []
  const isSite = prompt.text.startsWith('The network filter now allows ')
  if (!isSite && !prompt.text.startsWith('The sandbox no longer keeps ')) return []
  const names = [...prompt.text.matchAll(isSite ? /"([^"]+?)(?::\d+)?"/g : /"([^"]+)"/g)].map(([, name]) => name)
  for (const name of names) reached.add(`allow session ${isSite ? 'SandboxNetworkAccess(domain:' : 'SandboxPathAccess(path:'}${name})`)
  return names
}

// What lets the agent act without asking, in the engine's own words. Null is what could not be read. The gate holds the
// same file, byte for byte. Never call it from a hook: whatever a hook awaits, it reads the moment the hook began.
// It always answers: the loops that ask would end with an error, and Birch would go on showing what it heard last.
export function policy($) {
  return read($).catch(unread)
}

async function read($) {
  const mode = await $.state.get({ plugin: 'engine', key: 'mode' })
  const rules = await $.state.get({ plugin: 'engine', key: 'rules' })
  // The settings do not name the hooks a plugin brings: who is loaded is all that can be told of those.
  const plugins = await $.state.get({ plugin: 'engine', key: 'plugins' })
  const kept = await $.state.get({ plugin: 'birch-remote', key: 'opened' })
  for (const rule of kept.value ?? []) reached.add(rule)
  let sandbox = null, hooks = null, origins = null
  try {
    sandbox = JSON.stringify(await $.settings.read({ key: 'sandbox' }) ?? {})
    const all = await $.settings.read({ key: 'hooks' }) ?? {}
    hooks = JSON.stringify([all.PreToolUse ?? [], all.PermissionRequest ?? []])
    origins = await originsOf($)
  } catch {}
  const said = {
    mode: mode.value ?? null,
    rules: rules.value?.rules?.map(r => `${r.behavior} ${r.source} ${r.rule}`).concat(...reached).sort() ?? null,
    plugins: plugins.value?.filter(p => p.scope !== 'builtin').map(p => `${p.state} ${p.scope} ${p.name}`).sort() ?? null,
    sandbox, hooks,
    folders: rules.value?.directories?.map(d => `${d.source} ${d.path}`).sort() ?? null,
    origins,
    status: [...loaded].sort(), // one the engine loaded before it asked this plugin is not here: then Birch knows none for its own
  }
  return JSON.stringify(said).length > MOST ? unread() : said
}

// The engine's list of plugins names no catalogue, and anybody's plugin may have the name of Birch's: only the settings say
// which `birch-status` is on, and who else calls a catalogue `birch`. Names alone, never a value.
async function originsOf($) {
  const said = new Set()
  for (const source of ['user', 'project', 'local', 'flag', 'policy']) {
    const settings = await $.settings.read({ source }) ?? {}
    for (const [name, on] of Object.entries(settings.enabledPlugins ?? {}))
      if (name.split('@')[0] === 'birch-status') said.add(`${on === false ? 'disabled' : 'enabled'} ${source} ${name}`)
    for (const catalogues of [settings.extraKnownMarketplaces, settings.additionalMarketplaces])
      if (Object.hasOwn(catalogues ?? {}, 'birch')) said.add(`names ${source} birch`)
  }
  return [...said].sort()
}

// What could not be read equals nothing, not even itself.
const alike = (one, other) => one !== null && JSON.stringify(one) === JSON.stringify(other)
export function same(a, b) {
  return PARTS.every(part => alike(a[part], b[part]))
}
