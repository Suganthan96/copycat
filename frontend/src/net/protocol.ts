// Messages between the browser and the Copycat game server (server/server.ts).
// Shared by both sides. Player ids in game messages are PUBLIC avatar ids: the server reshuffles
// them after every blackout, so a modified client can't follow who is who through a Copy.

import type { MatchState } from '../game/match'

export const MAX_PLAYERS = 4

export interface RoomInfo {
  code: string
  names: string[]          // seat order, joined players only
  you: number              // your seat
  host: number             // seat of the host (can start the game)
  inGame: boolean
}

export type ClientMsg =
  | { t: 'create'; name: string }
  | { t: 'join'; code: string; name: string }
  | { t: 'leave' }
  | { t: 'start' }                                  // host only, needs 4 players
  // in-game
  | { t: 'ready' }                                  // intro: "start round 1" / tally: "continue"
  | { t: 'move'; x: number; y: number }
  | { t: 'copy'; target: number }
  | { t: 'challenge'; target: number; slot: number }
  | { t: 'answer'; claim: number }
  | { t: 'close' }                                  // dismiss a challenge result
  | { t: 'vote'; choice: number | null }

export type ServerMsg =
  | { t: 'room'; room: RoomInfo | null }            // null = you're not in a room
  | { t: 'error'; text: string }
  | { t: 'view'; view: MatchState }                 // your private view of the game
  | { t: 'pos'; id: number; x: number; y: number }  // an avatar stepped (or your move was corrected)
  | { t: 'event'; ev: 'blackout' | 'glitch' | 'meeting' | 'sync'; id?: number }
  | { t: 'aborted'; text: string }                  // the game stopped (someone left)
