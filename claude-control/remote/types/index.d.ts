/** Grows with every turn, every dialog opened or closed, and every change of the mode, the rules or the plugins. */
export type Position = number

/** Whether the gate is there: it repeats each number, and none is used twice. */
export type Call = number

/** Whether this Claude may ask what no hook tells. True to its end, through /clear and a new load of the plugin. */
export type Unheard = boolean

declare module 'claude-code' {
  interface PluginState {
    'birch-remote': { position: Position; call: Call; unheard: Unheard }
  }
}
