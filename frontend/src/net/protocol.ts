// Messages between the browser and the movement relay (server/server.ts).
// The game itself is onchain. The relay only passes footsteps between the four seated players, by PUBLIC
// avatar id, and shows the names they picked in the lobby. It is never told roles, faces or traits.
//
// `epoch` counts the times avatars may have been reshuffled (once per resolved round): steps are only
// shown to players who are in the same epoch, so an old and a new mapping never mix.

export const MAX_PLAYERS = 4

/** what a seated player signs (with their game wallet) to enter the relay */
export const relayMessage = (room: string, at: number) => `Copycat movement relay\nroom: ${room}\nat: ${at}`

export type ClientMsg =
  | { t: 'hello'; room: string; address: string; name: string; at: number; sig: string }
  | { t: 'claim'; epoch: number; avatar: number; x: number; y: number }   // "I move this avatar"
  | { t: 'move'; epoch: number; x: number; y: number }

export type ServerMsg =
  | { t: 'names'; names: Record<string, string> }                          // by lower-case address
  | { t: 'pos'; epoch: number; id: number; x: number; y: number }
  | { t: 'refused'; epoch: number }                                        // that avatar was already claimed
  | { t: 'error'; text: string }
  | { t: 'replaced' }                                                     // the same wallet connected again (another tab): this one stops
