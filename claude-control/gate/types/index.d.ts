/** The session the gate stands in. */
export type Session = string

declare module 'claude-code' {
  interface PluginState {
    'birch-remote-gate': { ready: Session }
  }
}
