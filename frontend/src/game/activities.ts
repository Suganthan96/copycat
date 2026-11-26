// Village activities: three stations near the plaza. Each one secretly tests one trait of the face
// you are wearing, in public:
//
//   Archery   shoot the target ring painted with your Rune
//   Cauldron  pour in the potion of your Colour
//   Bell      ring the bell your Number of times
//
// First pick the answer, then stop a sweeping marker inside the gold zone (the timing bar).
// HIT = right answer AND good timing. Everyone who is looking sees HIT or MISS float over your head.
//  - a real owner always knows the answer, so they only miss on timing
//  - the Copycat knows just one trait of a stolen face, so the other two stations are a gamble -
//    but a timing miss gives everyone an excuse ("I just mistimed it")
//  - a HIT gives back your challenge if you've used it
//  - one station per round, and not the same one twice in a row (a copy wipes which one you used last)

import type { StationKind } from './mapData'

export interface ActivityInfo {
  slot: number                 // which trait it tests (index into SLOTS)
  name: string                 // shown in the HUD
  verb: string                 // button label in the mini-game
  pick: string                 // the question
}

export const ACTIVITIES: Record<StationKind, ActivityInfo> = {
  archery: { slot: 0, name: 'Archery', verb: 'SHOOT', pick: 'Which target is yours? Aim at your Rune.' },
  cauldron: { slot: 1, name: 'Potion brewing', verb: 'POUR', pick: 'Which potion is yours? Pour your Colour.' },
  bell: { slot: 2, name: 'Bell strike', verb: 'STRIKE', pick: 'How many times? Ring your Number.' },
}

/** width of the gold zone on the timing bar (0..1); a careful player hits it most of the time */
export const TIMING_ZONE = 0.3
/** time for the marker to sweep across the bar and back */
export const SWEEP_MS = 1300
/** how often a bot's timing is good */
export const BOT_TIMING = 0.85
