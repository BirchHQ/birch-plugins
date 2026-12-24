/** Grows with every turn, every dialog opened or closed, and every change of the mode or the rules. */
export type Position = number

declare module 'claude-code' {
  interface PluginState {
    'birch-remote': { position: Position }
  }
}
