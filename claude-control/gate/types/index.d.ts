/** The session the gate stands in. */
export type Session = string

/** The last of birch-remote's calls the gate has answered. */
export type Heard = number

declare module 'claude-code' {
  interface PluginState {
    'birch-remote-gate': { ready: Session; heard: Heard }
  }
}
