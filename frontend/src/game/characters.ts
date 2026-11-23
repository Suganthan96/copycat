// The four playable avatars (Kenney Tiny Dungeon heroes) and their ring colours.
// Frame index = row * 12 + col on the dungeon sheet.
export interface Hero { id: number; name: string; frame: number; ring: number; css: string }

export const HEROES: Hero[] = [
  { id: 0, name: 'Mage',    frame: 7 * 12 + 0, ring: 0xef4444, css: '#ef4444' },
  { id: 1, name: 'Knight',  frame: 8 * 12 + 1, ring: 0x3b82f6, css: '#3b82f6' },
  { id: 2, name: 'Ranger',  frame: 9 * 12 + 4, ring: 0x22c55e, css: '#22c55e' },
  { id: 3, name: 'Brawler', frame: 7 * 12 + 4, ring: 0xeab308, css: '#eab308' },
]

export const YOU = 3  // the hero the local player controls
