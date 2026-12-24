/** Grows with every turn, every dialog opened or closed, and every change of the mode, the rules or the plugins. */
export type Position = number

/** Whether the gate is there: it repeats each number, and none is used twice. */
export type Call = number

declare module 'claude-code' {
  interface PluginState {
    'birch-remote': { position: Position; call: Call }
  }
}
