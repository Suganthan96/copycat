// Deterministic world map. Houses are spread across the whole world along a road network,
// and trees use one even density everywhere (jittered grid), so there is no obvious "village block".
// Natural features: big lake with dock, pond + stream, frozen lake, rocky highlands, quarry, campsite.
//
// Output:
//  - ops:     Kenney sprite draw ops for the top-down renderer (Phaser ArenaScene)
//  - ground + objects: a semantic layout for the procedural isometric renderer
//  - solid:   collision grid
// Kenney sheets are 12 columns x 11 rows of 16px tiles with no gaps (the "packed" versions).

export const TILE = 16
export const MAP_W = 68
export const MAP_H = 46

export type Sheet = 'town' | 'dungeon'
export interface Op { sheet: Sheet; r: number; c: number; x: number; y: number }

// ---- semantic layout (art-style independent), used by the isometric renderer ----
export type Ground = 'grass' | 'dirt' | 'path' | 'water' | 'deep' | 'sand' | 'ice' | 'snow' | 'rock' | 'plank'
export type PropType =
  | 'sign' | 'barrel' | 'bucket' | 'cart' | 'hive' | 'target' | 'log' | 'bow' | 'tool'
  | 'table' | 'stool' | 'anvil' | 'chest' | 'well'
  | 'campfire' | 'tent' | 'stump' | 'boat' | 'crate'
  | StationKind                                         // the three activity stations

/** activity stations (see activities.ts): stand next to one and press F */
export type StationKind = 'archery' | 'cauldron' | 'bell'
export interface Station { kind: StationKind; x: number; y: number }
export type Obj =
  | { kind: 'house'; x: number; y: number; w: number; h: number; roof: 'red' | 'slate'; wall: 'stone' | 'wood'; tall: boolean }
  | { kind: 'tree'; x: number; y: number; big: boolean; autumn: boolean; snowy?: boolean }
  | { kind: 'bush'; x: number; y: number }
  | { kind: 'rock'; x: number; y: number; big: boolean; snowy?: boolean }
  | { kind: 'fence'; x: number; y: number; len: number; dir: 'h' | 'v' }
  | { kind: 'prop'; x: number; y: number; type: PropType }
  | { kind: 'deco'; x: number; y: number; type: 'flower' | 'sprout' | 'mushroom' | 'reeds' | 'lily' }

export interface VillageMap {
  ops: Op[]
  solid: boolean[][]          // solid[y][x] = true when a tile blocks walking
  glows: [number, number][]   // tile positions that get a warm lantern glow
  spawns: { x: number; y: number }[]
  ground: Ground[][]          // ground[y][x]
  objects: Obj[]
  stations: Station[]
}

// Kenney sheet tile -> semantic prop type
const TOWN_PROPS: Record<string, PropType> = {
  '6,11': 'sign', '10,11': 'bucket', '8,11': 'barrel', '4,9': 'cart', '7,10': 'hive',
  '7,11': 'target', '8,10': 'log', '9,11': 'bow', '10,8': 'tool', '9,9': 'tool', '9,8': 'tool',
}
const DUNGEON_PROPS: Record<string, PropType> = {
  '6,0': 'table', '6,1': 'stool', '6,2': 'anvil', '7,5': 'chest', '7,6': 'chest',
}

export const SHEET_COLS = 12
export const frameOf = (r: number, c: number) => r * SHEET_COLS + c

export function generateVillage(seed = 21): VillageMap {
  let s = seed
  const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647

  const ops: Op[] = []
  const occ = new Set<string>()      // tiles used (blocks random placement)
  const solidSet = new Set<string>() // tiles that block walking
  const glows: [number, number][] = []
  const objects: Obj[] = []
  const ground: Ground[][] = Array.from({ length: MAP_H }, () => Array<Ground>(MAP_W).fill('grass'))
  const key = (x: number, y: number) => `${x},${y}`
  const inMap = (x: number, y: number) => x >= 0 && y >= 0 && x < MAP_W && y < MAP_H
  const gnd = (x: number, y: number) => (inMap(x, y) ? ground[y][x] : 'water')

  const setGround = (x: number, y: number, g: Ground) => { if (inMap(x, y)) ground[y][x] = g }
  const t = (r: number, c: number, x: number, y: number) => { ops.push({ sheet: 'town', r, c, x, y }) }
  const d = (r: number, c: number, x: number, y: number) => { ops.push({ sheet: 'dungeon', r, c, x, y }) }
  const mark = (x: number, y: number, w = 1, h = 1, solid = true) => {
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      occ.add(key(x + i, y + j))
      if (solid) solidSet.add(key(x + i, y + j))
    }
  }
  const free = (x: number, y: number, w = 1, h = 1) => {
    if (x < 0 || y < 0 || x + w > MAP_W || y + h > MAP_H) return false
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) if (occ.has(key(x + i, y + j))) return false
    return true
  }
  const allGround = (x: number, y: number, w: number, h: number, ok: Ground[]) => {
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) if (!ok.includes(gnd(x + i, y + j))) return false
    return true
  }

  // ================================================================ base grass
  for (let y = 0; y < MAP_H; y++) for (let x = 0; x < MAP_W; x++) {
    const k = rnd()
    t(0, k < 0.78 ? 0 : k < 0.93 ? 1 : 2, x, y)
  }

  // ================================================================ natural features
  const noisy = (x: number, y: number) => Math.sin(x * 1.7 + y * 0.9) * 0.08 + Math.cos(x * 0.6 - y * 1.3) * 0.08
  const blob = (cx: number, cy: number, rx: number, ry: number, rings: [number, Ground, boolean][]) => {
    for (let y = Math.floor(cy - ry * 1.6); y <= Math.ceil(cy + ry * 1.6); y++)
      for (let x = Math.floor(cx - rx * 1.6); x <= Math.ceil(cx + rx * 1.6); x++) {
        if (!inMap(x, y)) continue
        const dist = Math.hypot((x - cx) / rx, (y - cy) / ry) + noisy(x, y)
        for (const [limit, g, solid] of rings) {
          if (dist <= limit) {
            if (ground[y][x] !== 'grass') break                 // don't overwrite another feature
            setGround(x, y, g)
            t(g === 'sand' || g === 'snow' ? 2 : g === 'rock' ? 3 : 0, g === 'rock' ? 7 : g === 'sand' || g === 'snow' ? 1 : 0, x, y)
            if (solid) mark(x, y, 1, 1, true)
            break
          }
        }
      }
  }
  blob(10, 39, 8.5, 5, [[0.5, 'deep', true], [1, 'water', true], [1.32, 'sand', false]])      // big lake (SW)
  blob(61, 4.5, 4.2, 2.8, [[0.45, 'deep', true], [1, 'water', true], [1.35, 'sand', false]])  // pond (NE)
  let sx = 60
  for (let y = 7; y <= 17; y++) {                                                             // stream south
    sx += rnd() < 0.33 ? 1 : rnd() < 0.5 ? -1 : 0
    sx = Math.max(58, Math.min(64, sx))
    for (const xx of [sx, sx + 1]) { setGround(xx, y, 'water'); mark(xx, y, 1, 1, true) }
  }
  blob(sx + 0.5, 19.5, 2.6, 1.8, [[1, 'water', true], [1.4, 'sand', false]])                  // stream pool
  blob(6, 4, 5, 3.2, [[1, 'ice', false], [1.55, 'snow', false]])                               // frozen lake (NW)
  blob(62.5, 31, 4.6, 7, [[1, 'rock', false]])                                                 // highlands (E)
  blob(52, 41.5, 4, 2.4, [[1, 'rock', false]])                                                 // quarry (SE)

  // dock on the big lake
  for (let y = 31; y <= 38; y++) if (['water', 'deep', 'sand'].includes(ground[y][13])) {
    setGround(13, y, 'plank'); solidSet.delete(key(13, y)); occ.add(key(13, y))
  }
  objects.push({ kind: 'prop', x: 12, y: 38, type: 'boat' })

  // ================================================================ dirt areas (before roads)
  const patch = (x0: number, y0: number, w: number, h: number) => {
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      const r = j === 0 ? 1 : j === h - 1 ? 3 : 2
      const c = i === 0 ? 0 : i === w - 1 ? 2 : 1
      t(r, c, x0 + i, y0 + j)
      setGround(x0 + i, y0 + j, 'dirt')
    }
    // not marked as occupied: the props placed on it need free tiles, and trees/houses
    // already skip dirt because they only go on grass
  }
  patch(6, 15, 7, 4)     // training ground (W)
  patch(23, 15, 8, 4)    // bee farm
  patch(39, 28, 9, 4)    // market (S of plaza)
  patch(29, 40, 7, 4)    // campsite (S)

  // ================================================================ activity stations
  // each sits in the middle of its own 5x5 dirt clearing near the plaza, reserved before houses and
  // trees go down, so it can always be reached from every side
  const stations: Station[] = [
    { kind: 'archery', x: 26, y: 20 },     // west of the plaza
    { kind: 'cauldron', x: 44, y: 21 },    // east of the plaza
    { kind: 'bell', x: 39, y: 16 },        // north of the plaza
  ]
  for (const st of stations) {
    patch(st.x - 2, st.y - 2, 5, 5)
    mark(st.x - 2, st.y - 2, 5, 5, false)  // keep the clearing empty...
    mark(st.x, st.y)                       // ...except the station itself, which blocks walking
    objects.push({ kind: 'prop', x: st.x, y: st.y, type: st.kind })
  }

  // ================================================================ roads spanning the world
  const path = (x: number, y: number) => {
    if (!inMap(x, y)) return
    const wasWater = ['water', 'deep'].includes(ground[y][x])
    t(3, 7, x, y); mark(x, y, 1, 1, false)
    solidSet.delete(key(x, y))                          // a road across water becomes a walkable bridge
    setGround(x, y, wasWater ? 'plank' : 'path')
  }
  const hroad = (x0: number, x1: number, y: number) => { for (let x = Math.min(x0, x1); x <= Math.max(x0, x1); x++) path(x, y) }
  const vroad = (x: number, y0: number, y1: number) => { for (let y = Math.min(y0, y1); y <= Math.max(y0, y1); y++) path(x, y) }
  const stair = (x0: number, y0: number, x1: number, y1: number) => {
    let x = x0, y = y0
    path(x, y)
    while (x !== x1 || y !== y1) {
      if (x !== x1 && (y === y1 || rnd() < 0.6)) x += Math.sign(x1 - x)
      else y += Math.sign(y1 - y)
      path(x, y)
    }
  }
  hroad(12, 55, 2)                     // north road: frozen lake <-> pond
  hroad(2, 64, 12)                     // upper avenue (bridges the stream)
  hroad(2, 54, 26)                     // lower avenue
  hroad(22, 50, 38)                    // south road (campsite / quarry)
  vroad(20, 2, 30); vroad(36, 2, 44); vroad(50, 2, 38)
  hroad(13, 20, 30)                    // to the dock
  stair(54, 26, 58, 31)                // into the highlands
  stair(50, 38, 52, 41)                // into the quarry
  stair(4, 12, 9, 7)                   // up to the frozen lake
  for (let y = 19; y <= 25; y++) for (let x = 33; x <= 39; x++) path(x, y)   // central plaza

  // ================================================================ houses spread along every road
  const gable = (x: number, y: number, col: number) => {
    const peak = col === 0 ? 3 : 7
    t(4, col, x, y); t(4, col + 1, x + 1, y); t(4, col + 2, x + 2, y)
    t(5, col, x, y + 1); t(5, peak, x + 1, y + 1); t(5, col + 2, x + 2, y + 1)
    t(6, col, x, y + 2); t(6, col + 1, x + 1, y + 2); t(6, col + 1, x + 2, y + 2)
    t(7, col + 1, x + 1, y + 2)
    mark(x, y, 3, 3); glows.push([x + 1, y + 3]); path(x + 1, y + 3)
    objects.push({ kind: 'house', x, y, w: 3, h: 3, roof: col === 0 ? 'slate' : 'red', wall: col === 0 ? 'wood' : 'stone', tall: false })
  }
  const tall = (x: number, y: number, col: number) => {
    for (let i = 0; i < 3; i++) { t(4, col + i, x + i, y); t(5, col + i, x + i, y + 1) }
    t(6, col, x, y + 2); t(6, col + 1, x + 1, y + 2); t(6, col + 1, x + 2, y + 2)
    t(7, col, x, y + 3); t(7, col + 1, x + 1, y + 3); t(7, col, x + 2, y + 3)
    mark(x, y, 3, 4); glows.push([x + 1, y + 4]); path(x + 1, y + 4)
    objects.push({ kind: 'house', x, y, w: 3, h: 4, roof: col === 0 ? 'slate' : 'red', wall: col === 0 ? 'wood' : 'stone', tall: true })
  }
  const houseAt: [number, number][] = []
  const farFromHouses = (x: number, y: number) => houseAt.every(([hx, hy]) => Math.abs(hx - x) > 5 || Math.abs(hy - y) > 5)
  // place a house whose door tile is (doorX, doorY); stub = extra path tiles linking door to the road
  const tryHouse = (x: number, y: number, isTall: boolean, stub: [number, number][] = []) => {
    const h = isTall ? 4 : 3
    // keep the meadow north of the campsite open (no house between the forest house and the tents)
    if (x + 2 >= 28 && x <= 34 && y + h - 1 >= 33 && y <= 37) return false
    if (!free(x - 1, y, 5, h) || !allGround(x - 1, y - 1, 5, h + 1, ['grass'])) return false
    if (!farFromHouses(x, y)) return false
    for (const [sx2, sy2] of stub) if (!['grass', 'path'].includes(gnd(sx2, sy2)) || (occ.has(key(sx2, sy2)) && gnd(sx2, sy2) !== 'path')) return false
    const col = rnd() < 0.5 ? 0 : 4
    if (isTall) tall(x, y, col); else gable(x, y, col)
    stub.forEach(([a, b]) => path(a, b))
    houseAt.push([x, y])
    // a little yard prop beside most houses
    const yard: [number, number] = [x + 3, y + h - 1]
    if (rnd() < 0.6 && free(...yard) && gnd(...yard) === 'grass') {
      const pick = [[8, 11], [10, 11], [6, 11], [8, 10]][Math.floor(rnd() * 4)]
      prop(pick[0], pick[1], ...yard)
    }
    return true
  }
  // a house right by the plaza (north-west corner), its door path joining the plaza
  gable(31, 15, 4)
  path(33, 18)
  houseAt.push([31, 15])
  // a house in the forest south of the lower avenue, its path running east to the main road
  gable(29, 27, 0)
  for (let x = 31; x <= 35; x++) path(x, 30)
  houseAt.push([29, 27])

  // north side of each horizontal road: door opens straight onto the road
  for (const [R, x0, x1] of [[12, 3, 62], [26, 3, 52], [38, 23, 48]] as const) {
    for (let x = x0; x < x1;) {
      const isTall = rnd() < 0.3
      if (rnd() < 0.8 && tryHouse(x, R - (isTall ? 4 : 3), isTall)) x += 7 + Math.floor(rnd() * 4)
      else x += 2
    }
  }
  // both sides of each vertical road: a short path links the door to the road
  for (const V of [20, 36, 50]) {
    for (let y = 3; y < MAP_H - 6;) {
      const side = rnd() < 0.5 ? -1 : 1
      const hx = side < 0 ? V - 4 : V + 2
      const doorY = y + 3
      const stub: [number, number][] = side < 0 ? [[V - 2, doorY], [V - 1, doorY]] : [[V + 1, doorY], [V + 2, doorY]]
      if (rnd() < 0.7 && tryHouse(hx, y, false, stub)) y += 8 + Math.floor(rnd() * 4)
      else y += 2
    }
  }

  // ================================================================ props
  function prop(r: number, c: number, x: number, y: number) {
    t(r, c, x, y); mark(x, y)
    const type = TOWN_PROPS[`${r},${c}`]
    if (type) objects.push({ kind: 'prop', x, y, type })
  }
  const propIf = (r: number, c: number, x: number, y: number) => { if (free(x, y)) prop(r, c, x, y) }
  const dprop = (r: number, c: number, x: number, y: number) => {
    if (!free(x, y)) return
    d(r, c, x, y); mark(x, y)
    const type = DUNGEON_PROPS[`${r},${c}`]
    if (type) objects.push({ kind: 'prop', x, y, type })
  }
  const special = (x: number, y: number, type: PropType) => { if (free(x, y)) { objects.push({ kind: 'prop', x, y, type }); mark(x, y) } }
  const hfence = (x: number, y: number, len: number) => {
    if (!free(x, y, len, 1)) return
    t(6, 8, x, y); for (let i = 1; i < len - 1; i++) t(6, 9, x + i, y); t(6, 10, x + len - 1, y)
    mark(x, y, len, 1)
    objects.push({ kind: 'fence', x, y, len, dir: 'h' })
  }

  // plaza: well in the middle, a few stalls around it
  t(7, 8, 36, 21); t(8, 8, 36, 22); mark(36, 21, 1, 2)
  objects.push({ kind: 'prop', x: 36, y: 22, type: 'well' })
  propIf(6, 11, 33, 19); propIf(10, 11, 37, 21); propIf(8, 11, 39, 19); propIf(8, 11, 33, 25); propIf(4, 9, 39, 23)
  dprop(6, 1, 35, 23); dprop(6, 0, 35, 24); dprop(6, 1, 37, 24)
  // market
  propIf(4, 9, 40, 29); propIf(8, 11, 42, 29); propIf(8, 11, 43, 30); propIf(6, 11, 46, 29); propIf(10, 11, 41, 31)
  dprop(7, 5, 40, 30); dprop(6, 0, 44, 29); dprop(6, 1, 45, 30); dprop(6, 2, 47, 31)
  // training ground
  ;[[7, 16], [9, 16], [11, 16], [8, 18]].forEach(([x, y]) => propIf(7, 11, x, y))
  propIf(9, 11, 12, 18); propIf(10, 8, 6, 18)
  // bee farm
  ;[[24, 16], [26, 17], [28, 16], [30, 17]].forEach(([x, y]) => propIf(7, 10, x, y))
  hfence(23, 19, 8)
  // campsite
  special(32, 41, 'campfire'); special(30, 40, 'tent'); special(34, 40, 'tent')
  special(31, 42, 'log'); special(33, 42, 'log'); special(35, 42, 'crate'); special(29, 42, 'crate')
  // fishing spot
  special(11, 31, 'barrel'); special(12, 31, 'crate')
  // signposts at crossroads
  ;[[21, 13], [37, 13], [51, 13], [21, 27], [51, 27], [37, 39], [21, 3], [51, 3]].forEach(([x, y]) => { if (gnd(x, y) === 'grass') propIf(6, 11, x, y) })

  // ================================================================ terrain dressing
  const rock = (x: number, y: number, big: boolean, snowy = false) => {
    if (!free(x, y)) return
    mark(x, y)
    objects.push({ kind: 'rock', x, y, big, snowy })
  }
  for (let y = 0; y < MAP_H; y++) for (let x = 0; x < MAP_W; x++) {
    const g = ground[y][x]
    if (g === 'rock' && free(x, y) && rnd() < 0.42) rock(x, y, rnd() < 0.55)
    if (g === 'snow' && free(x, y) && rnd() < 0.14) rock(x, y, rnd() < 0.4, true)
    if (g === 'water' && rnd() < 0.12) objects.push({ kind: 'deco', x, y, type: 'lily' })
    if (g === 'sand' && free(x, y) && rnd() < 0.22) { objects.push({ kind: 'deco', x, y, type: 'reeds' }); mark(x, y, 1, 1, false) }
  }

  // ================================================================ trees: one even density everywhere
  const smallTree = (x: number, y: number, o: boolean, snowy: boolean) => {
    if (!free(x, y)) return
    t(2, o ? 3 : 4, x, y); mark(x, y)
    objects.push({ kind: 'tree', x, y, big: false, autumn: o, snowy })
  }
  const tallTree = (x: number, y: number, o: boolean, snowy: boolean) => {
    if (!free(x, y, 1, 2)) return smallTree(x, y, o, snowy)
    t(0, o ? 3 : 4, x, y); t(1, o ? 3 : 4, x, y + 1); mark(x, y, 1, 2)
    objects.push({ kind: 'tree', x, y: y + 1, big: true, autumn: o, snowy })
  }
  const bush = (x: number, y: number) => {
    if (!free(x, y)) return
    t(0, 5, x, y); mark(x, y)
    objects.push({ kind: 'bush', x, y })
  }
  const nearFrost = (x: number, y: number) => Math.hypot(x - 6, (y - 4) * 1.3) < 11
  // jittered grid: one tree per 2x2 cell, at a random spot inside it -> evenly spaced, never clumped
  for (let cy = 0; cy < MAP_H; cy += 2) for (let cx = 0; cx < MAP_W; cx += 2) {
    if (rnd() > 0.78) continue
    const x = cx + Math.floor(rnd() * 2), y = cy + Math.floor(rnd() * 2)
    if (!['grass', 'snow'].includes(gnd(x, y))) continue
    const snowy = nearFrost(x, y)            // snowy pines around the frozen lake
    if (rnd() < 0.4) tallTree(x, y, !snowy && rnd() < 0.3, snowy); else smallTree(x, y, !snowy && rnd() < 0.3, snowy)
  }

  // ================================================================ small stuff (evenly sprinkled)
  for (let y = 0; y < MAP_H; y++) for (let x = 0; x < MAP_W; x++) {
    if (!free(x, y) || ground[y][x] !== 'grass') continue
    const k = rnd()
    if (k < 0.06) bush(x, y)
    else if (k < 0.075) rock(x, y, rnd() < 0.3)
    else if (k < 0.085) special(x, y, 'stump')
    else if (k < 0.13) { t(0, 2, x, y); mark(x, y, 1, 1, false); objects.push({ kind: 'deco', x, y, type: 'flower' }) }
    else if (k < 0.15) { t(1, 5, x, y); mark(x, y, 1, 1, false); objects.push({ kind: 'deco', x, y, type: 'sprout' }) }
    else if (k < 0.16) { t(2, 5, x, y); mark(x, y, 1, 1, false); objects.push({ kind: 'deco', x, y, type: 'mushroom' }) }
  }

  // collision grid
  const solid: boolean[][] = []
  for (let y = 0; y < MAP_H; y++) {
    const row: boolean[] = []
    for (let x = 0; x < MAP_W; x++) row.push(solidSet.has(key(x, y)))
    solid.push(row)
  }

  const spawns = [{ x: 34, y: 20 }, { x: 38, y: 20 }, { x: 34, y: 25 }, { x: 38, y: 25 }]
  return { ops, solid, glows, spawns, ground, objects, stations }
}
