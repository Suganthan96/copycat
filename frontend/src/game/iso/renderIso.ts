// Procedural isometric renderer: paints the village layout in a hand-drawn, cartoon style
// (thick plum outlines, scalloped round-canopy trees, diamond tiles) without any external art.
import { MAP_W, MAP_H, type VillageMap, type Obj, type PropType } from '../mapData'
import { HEROES, YOU } from '../characters'

export const TW = 64          // tile width on screen (diamond)
export const TH = 32          // tile height on screen
const PAD_TOP = 140           // room above the map for tall trees/roofs
const PAD = 40
const INK = '#2a1330'         // outline colour
const SKIN = '#f6d3b0'        // hero skin tone
const LW = 2.2                // outline width

export interface IsoCanvas { canvas: HTMLCanvasElement; toScreen: (x: number, y: number) => { sx: number; sy: number } }

type Pt = [number, number]

/** A pre-painted object: draw `canvas` so that pixel (ax, ay) lands on the tile centre. */
export interface IsoSprite { key: string; canvas: HTMLCanvasElement; ax: number; ay: number }

export interface IsoPainter {
  W: number
  H: number
  /** tile centre (x, y) -> world pixel */
  C: (x: number, y: number) => Pt
  /** world pixel -> tile (may be outside the map) */
  toTile: (px: number, py: number) => { x: number; y: number }
  /** flat layer: terrain, water, paths, flowers */
  paintGround: () => HTMLCanvasElement
  /** objects that stand up (trees, houses, props...) and need depth sorting */
  objects: Obj[]
  depthOf: (o: Obj) => number
  sprite: (o: Obj) => IsoSprite
  /** view 0..8 = S, SSW, SW, WSW, W, WNW, NW, NNW, N (mirror for the east side = 16 directions); step = walk frame (-1, 0, 1) */
  heroSprite: (i: number, marker?: boolean, view?: number, step?: number) => IsoSprite
  /** a standing hero painted `scale` times larger (sharp art for the landing page) */
  heroHiRes: (i: number, view?: number, scale?: number) => HTMLCanvasElement
  propHiRes: (type: PropType, scale?: number) => HTMLCanvasElement
}

const hashXY = (x: number, y: number) => ((x * 73856093) ^ (y * 19349663)) >>> 0
const hashStr = (str: string) => { let h = 2166136261; for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619); return h >>> 0 }

/** Static preview: ground + every sprite composited into one big canvas. */
export function renderIso(map: VillageMap, seed = 7, heroes = true): IsoCanvas {
  const p = createIsoPainter(map, seed)
  const canvas = p.paintGround()
  const ctx = canvas.getContext('2d')!
  const items = [
    ...p.objects.map(o => ({ d: p.depthOf(o), spr: p.sprite(o), at: p.C(o.x, o.y) })),
    ...(heroes ? map.spawns : []).map((sp, i) => ({ d: sp.x + sp.y + 0.5, spr: p.heroSprite(i, i === YOU), at: p.C(sp.x, sp.y) })),
  ].sort((a, b) => a.d - b.d)
  for (const it of items) ctx.drawImage(it.spr.canvas, it.at[0] - it.spr.ax, it.at[1] - it.spr.ay)
  return { canvas, toScreen: (x, y) => { const [sx, sy] = p.C(x, y); return { sx, sy } } }
}

export function createIsoPainter(map: VillageMap, seed = 7): IsoPainter {
  let s = seed
  const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647
  const pick = <T,>(arr: T[]) => arr[Math.floor(rnd() * arr.length)]

  const W = (MAP_W + MAP_H) * (TW / 2) + PAD * 2
  const H = (MAP_W + MAP_H) * (TH / 2) + PAD_TOP + PAD
  const OX = MAP_H * (TW / 2) + PAD
  const OY = PAD_TOP

  const newCtx = (w: number, h: number) => {
    const c = document.createElement('canvas')
    c.width = Math.max(1, Math.ceil(w)); c.height = Math.max(1, Math.ceil(h))
    const ctx = c.getContext('2d')!
    ctx.lineJoin = 'round'; ctx.lineCap = 'round'
    return { c, ctx }
  }
  // the context every painter draws into (ground canvas, or one sprite canvas at a time)
  let g: CanvasRenderingContext2D = newCtx(1, 1).ctx
  // which hero view is being painted (0 S, 1 SW, 2 W, 3 NW, 4 N); read by the hero helpers
  let heroView = 1

  // grid point (corner) -> screen
  const P = (x: number, y: number): Pt => [(x - y) * (TW / 2) + OX, (x + y) * (TH / 2) + OY]
  // centre of tile (x,y) on the ground
  const C = (x: number, y: number): Pt => P(x + 0.5, y + 0.5)
  const toTile = (px: number, py: number) => {
    const a = (px - OX) / (TW / 2), b = (py - OY) / (TH / 2)   // a = x - y, b = x + y
    return { x: Math.floor((a + b) / 2), y: Math.floor((b - a) / 2) }
  }

  const poly = (pts: Pt[], fill: string, stroke: string | null = INK, lw = LW) => {
    g.beginPath()
    pts.forEach(([px, py], i) => (i ? g.lineTo(px, py) : g.moveTo(px, py)))
    g.closePath()
    g.fillStyle = fill
    g.fill()
    if (stroke) { g.strokeStyle = stroke; g.lineWidth = lw; g.stroke() }
  }
  const circle = (cx: number, cy: number, r: number, fill: string) => {
    g.beginPath(); g.arc(cx, cy, r, 0, Math.PI * 2); g.fillStyle = fill; g.fill()
  }
  const ellipse = (cx: number, cy: number, rx: number, ry: number, fill: string, stroke: string | null = INK, lw = LW) => {
    g.beginPath(); g.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2); g.fillStyle = fill; g.fill()
    if (stroke) { g.strokeStyle = stroke; g.lineWidth = lw; g.stroke() }
  }
  const diamond = (x: number, y: number): Pt[] => [P(x, y), P(x + 1, y), P(x + 1, y + 1), P(x, y + 1)]

  // ------------------------------------------------------------------ objects + sprite cache
  const depthOf = (o: Obj) => (o.kind === 'house' ? (o.x + o.w - 1) + (o.y + o.h - 1) + 0.6 : o.kind === 'fence' ? (o.dir === 'h' ? o.x + o.len - 1 + o.y : o.x + o.y + o.len - 1) : o.x + o.y) + o.x * 0.001
  const objects = map.objects.filter(o => !(o.kind === 'deco' && o.type !== 'mushroom' && o.type !== 'reeds'))
  const cache = new Map<string, IsoSprite>()

  // identical-looking objects share one texture: trees/bushes/rocks come in a handful of variants
  const keyOf = (o: Obj): string => {
    const v = (n: number) => hashXY(o.x, o.y) % n
    switch (o.kind) {
      case 'tree': return `tree|${o.big}|${o.autumn}|${!!o.snowy}|${v(16)}`
      case 'bush': return `bush|${v(8)}`
      case 'rock': return `rock|${o.big}|${!!o.snowy}|${v(8)}`
      case 'prop': return `prop|${o.type}|${v(3)}`
      case 'deco': return `deco|${o.type}|${v(5)}`
      default: return `${o.kind}|${o.x}|${o.y}`          // houses and fences are unique
    }
  }
  // how far a sprite can reach from its tile centre: [left, top, right, bottom]
  const boundsOf = (o: Obj): [number, number, number, number] => {
    const [ax, ay] = C(o.x, o.y)
    const box = (w: number, h: number, up: number): [number, number, number, number] =>
      [ax - P(o.x, o.y + h)[0] + 24, ay - P(o.x, o.y)[1] + up, P(o.x + w, o.y)[0] - ax + 24, P(o.x + w, o.y + h)[1] - ay + 24]
    switch (o.kind) {
      case 'tree': return [80, 215, 80, 28]
      case 'bush': return [46, 72, 46, 22]
      case 'rock': return [52, 82, 52, 22]
      case 'deco': return [32, 52, 32, 16]
      case 'prop': return [86, 104, 86, 82]
      case 'house': return box(o.w, o.h, 210)
      case 'fence': return o.dir === 'h' ? box(o.len, 1, 60) : box(1, o.len, 60)
    }
  }
  function paintSprite(key: string, b: [number, number, number, number], at: Pt, draw: () => void): IsoSprite {
    const hit = cache.get(key)
    if (hit) return hit
    const [l, t, r, btm] = b
    const { c, ctx } = newCtx(l + r, t + btm)
    ctx.translate(l - at[0], t - at[1])
    g = ctx
    s = (hashStr(key) % 2147483646) + 1     // deterministic look per variant
    draw()
    const spr = { key, canvas: c, ax: l, ay: t }
    cache.set(key, spr)
    return spr
  }
  const sprite = (o: Obj) => paintSprite(keyOf(o), boundsOf(o), C(o.x, o.y), () => drawObj(o))
  const heroSprite = (i: number, marker = false, view = 2, step = 0) =>
    paintSprite(`hero|${i}|${marker}|${view}|${step}`, [46, 150, 46, 24], C(0, 0), () => drawHero(0, 0, i, marker, view, step))

  const heroHiRes = (i: number, view = 2, scale = 3) => {
    const [l, t, r, btm] = [46, 150, 46, 24]
    const { c, ctx } = newCtx((l + r) * scale, (t + btm) * scale)
    const at = C(0, 0)
    ctx.scale(scale, scale)
    ctx.translate(l - at[0], t - at[1])
    g = ctx
    s = (hashStr(`hero|${i}`) % 2147483646) + 1
    drawHero(0, 0, i, false, view, 0)
    return c
  }

  // a single prop (station, chest, well...) drawn at `scale`, for the landing page
  const propHiRes = (type: PropType, scale = 2) => {
    const [l, t, r, btm] = [86, 104, 86, 82]
    const { c, ctx } = newCtx((l + r) * scale, (t + btm) * scale)
    const at = C(0, 0)
    ctx.scale(scale, scale)
    ctx.translate(l - at[0], t - at[1])
    g = ctx
    s = (hashStr(`prop|${type}`) % 2147483646) + 1
    drawProp(0, 0, type)
    return c
  }

  return { W, H, C, toTile, paintGround, objects, depthOf, sprite, heroSprite, heroHiRes, propHiRes }

  // ------------------------------------------------------------------ ground
  function paintGround(): HTMLCanvasElement {
  const { c: groundCanvas, ctx } = newCtx(W, H)
  g = ctx
  s = seed
  const GRASS = ['#7da23c', '#6f9334', '#86ab45', '#749a37']
  const DIRT = ['#7a4d28', '#6f4522']
  for (let y = 0; y < MAP_H; y++) for (let x = 0; x < MAP_W; x++) {
    const gnd = map.ground[y][x]
    const d = diamond(x, y)
    if (gnd === 'grass') {
      poly(d, GRASS[(x * 7 + y * 3 + Math.floor(rnd() * 2)) % GRASS.length], '#4d6b22', 1.2)
      // grass tufts: little "w" strokes
      g.strokeStyle = '#557826'; g.lineWidth = 1.4
      for (let k = 0; k < 2; k++) {
        const [cx, cy] = C(x, y)
        const tx = cx + (rnd() - 0.5) * 30, ty = cy + (rnd() - 0.5) * 12
        g.beginPath(); g.moveTo(tx - 4, ty - 2); g.lineTo(tx - 2, ty + 2); g.lineTo(tx, ty - 1); g.lineTo(tx + 2, ty + 2); g.lineTo(tx + 4, ty - 2); g.stroke()
      }
    } else if (gnd === 'dirt') {
      poly(d, DIRT[(x + y) % 2], '#4a2c16', 1.2)
      for (let k = 0; k < 3; k++) {
        const [cx, cy] = C(x, y)
        circle(cx + (rnd() - 0.5) * 34, cy + (rnd() - 0.5) * 14, 1.6, '#5c3519')
      }
    } else if (gnd === 'water' || gnd === 'deep') {
      paintWater(x, y, gnd === 'deep')
    } else if (gnd === 'sand') {
      poly(d, (x + y) % 2 ? '#e9c56c' : '#e2bb5e', '#b38c3c', 1.2)
      for (let k = 0; k < 4; k++) { const [cx, cy] = C(x, y); circle(cx + (rnd() - 0.5) * 34, cy + (rnd() - 0.5) * 14, 1.3, '#c99f48') }
    } else if (gnd === 'ice') {
      poly(d, (x + y) % 2 ? '#eaf5fd' : '#dceefb', '#a7d2f0', 1.6)
      const [cx, cy] = C(x, y)
      g.strokeStyle = '#b9dcf3'; g.lineWidth = 1.2
      g.beginPath(); g.moveTo(cx - 12 + rnd() * 6, cy - 4); g.lineTo(cx, cy + 1); g.lineTo(cx + 10, cy - 3 + rnd() * 5); g.stroke()
    } else if (gnd === 'snow') {
      poly(d, (x + y) % 2 ? '#f6f8fc' : '#eef2f8', '#c9d6e8', 1.2)
      const [cx, cy] = C(x, y)
      ellipse(cx + (rnd() - 0.5) * 20, cy + (rnd() - 0.5) * 8, 7, 2.6, '#dde6f2', null)
    } else if (gnd === 'rock') {
      poly(d, '#6a5a7b', INK, 1.4)
      // flagstones: split the diamond into slabs
      const [cx, cy] = C(x, y)
      const slabs: [number, number, number, number][] = [[-12, -2, 11, 6], [10, -3, 12, 6], [0, 6, 12, 5], [-1, -9, 10, 4]]
      for (const [dx, dy, rx, ry] of slabs) ellipse(cx + dx, cy + dy, rx, ry, pick(['#7d6c8f', '#76668a', '#85759a']), INK, 1.2)
    } else if (gnd === 'plank') {
      paintWater(x, y, false)
      // a wooden dock / bridge sits on top of the water
      const lift: Pt[] = d.map(([px, py]) => [px, py - 2])
      poly(lift, '#b98048', INK, 1.6)
      g.strokeStyle = '#8a5a2e'; g.lineWidth = 1.4
      for (let k = 1; k < 4; k++) {
        const a = P(x + k / 4, y), b = P(x + k / 4, y + 1)
        g.beginPath(); g.moveTo(a[0], a[1] - 2); g.lineTo(b[0], b[1] - 2); g.stroke()
      }
    } else if (gnd === 'path') {
      // cobblestone path: dark mortar + rounded purple-grey stones
      poly(d, '#3d2c47', INK, 1.4)
      const [cx, cy] = C(x, y)
      const stones: Pt[] = [[-14, -2], [0, -7], [14, -2], [-6, 5], [8, 5], [0, 0]]
      for (const [dx, dy] of stones) {
        if (rnd() < 0.15) continue
        ellipse(cx + dx + (rnd() - 0.5) * 3, cy + dy + (rnd() - 0.5) * 2, 6 + rnd() * 2, 3.2 + rnd(), pick(['#6f5c80', '#7a6a8c', '#655374']), INK, 1.2)
      }
    }
  }
  // ground decorations (flowers / sprouts / lily pads) are flat, draw them on the ground pass
  for (const o of map.objects) {
    if (o.kind !== 'deco' || o.type === 'mushroom' || o.type === 'reeds') continue
    const [cx, cy] = C(o.x, o.y)
    if (o.type === 'lily') {
      const lx = cx + (rnd() - 0.5) * 18, ly = cy + 6 + (rnd() - 0.5) * 6
      ellipse(lx, ly, 7, 3.5, '#4f8f3a', INK, 1.2)
      g.fillStyle = '#3f78c8'; g.beginPath(); g.moveTo(lx, ly); g.lineTo(lx + 7, ly - 1.5); g.lineTo(lx + 7, ly + 1.5); g.fill()
      if (rnd() < 0.4) flower(lx - 2, ly - 1, 2.2, '#f3a5c8')
    } else if (o.type === 'flower') {
      const col = pick(['#f2c14e', '#ffffff', '#e86aa8', '#6ec3f0'])
      for (let k = 0; k < 4; k++) flower(cx + (rnd() - 0.5) * 30, cy + (rnd() - 0.5) * 12, 3, col)
    } else {
      sprout(cx, cy)
    }
  }
  return groundCanvas
  }

  // ================================================================== painters
  function drawObj(o: Obj) {
    switch (o.kind) {
      case 'tree': return drawTree(o.x, o.y, o.big, o.autumn, !!o.snowy)
      case 'bush': return drawBush(o.x, o.y)
      case 'rock': return drawRock(o.x, o.y, o.big, !!o.snowy)
      case 'house': return drawHouse(o)
      case 'fence': return drawFence(o.x, o.y, o.len, o.dir)
      case 'prop': return drawProp(o.x, o.y, o.type)
      case 'deco': return o.type === 'reeds' ? drawReeds(o.x, o.y) : drawMushroom(o.x, o.y)
    }
  }

  // water sits a few pixels below the land; earth banks show where land meets water
  function paintWater(x: number, y: number, deep: boolean) {
    const isWet = (xx: number, yy: number) =>
      xx >= 0 && yy >= 0 && xx < MAP_W && yy < MAP_H && ['water', 'deep', 'plank'].includes(map.ground[yy][xx])
    const DROP = 7
    const dn = (p: Pt): Pt => [p[0], p[1] + DROP]
    const surface: Pt[] = diamond(x, y).map(dn)
    poly(surface, deep ? '#2b5aa8' : '#3f7bcb', '#22447f', 1.4)
    if (!isWet(x, y - 1)) poly([P(x, y), P(x + 1, y), dn(P(x + 1, y)), dn(P(x, y))], '#a07a43', INK, 1.4)
    if (!isWet(x - 1, y)) poly([P(x, y), P(x, y + 1), dn(P(x, y + 1)), dn(P(x, y))], '#7f5f33', INK, 1.4)
    // ripples
    const [cx, cy] = C(x, y)
    g.strokeStyle = deep ? '#4a7cc6' : '#79aee8'; g.lineWidth = 1.6
    for (let k = 0; k < 2; k++) {
      const wx = cx + (rnd() - 0.5) * 26, wy = cy + DROP + (rnd() - 0.5) * 10
      g.beginPath(); g.moveTo(wx - 6, wy); g.quadraticCurveTo(wx - 3, wy - 3, wx, wy); g.quadraticCurveTo(wx + 3, wy + 3, wx + 6, wy); g.stroke()
    }
  }

  function drawRock(x: number, y: number, big: boolean, snowy: boolean) {
    const [cx, cy] = C(x, y)
    const sc = (big ? 1.5 : 0.85) * (0.85 + rnd() * 0.3)
    shadow(cx, cy, 16 * sc)
    const jag = (n: number) => (rnd() - 0.5) * n
    const outline: Pt[] = [
      [cx - 17 * sc, cy + jag(3)], [cx - 15 * sc, cy - 16 * sc + jag(4)], [cx - 6 * sc, cy - 27 * sc + jag(4)],
      [cx + 7 * sc, cy - 25 * sc + jag(4)], [cx + 16 * sc, cy - 13 * sc + jag(4)], [cx + 17 * sc, cy + jag(3)], [cx, cy + 5 * sc],
    ]
    poly(outline, '#77688c')
    // facets: darker right side, lighter top
    poly([outline[3], outline[4], outline[5], outline[6], [cx + 2 * sc, cy - 10 * sc]], '#5e5072', null)
    poly([outline[1], outline[2], outline[3], [cx + 2 * sc, cy - 10 * sc]], '#9488a8', null)
    poly(outline, 'rgba(0,0,0,0)')
    g.strokeStyle = INK; g.lineWidth = 1.4
    g.beginPath(); g.moveTo(cx + 2 * sc, cy - 10 * sc); g.lineTo(outline[3][0], outline[3][1]); g.moveTo(cx + 2 * sc, cy - 10 * sc); g.lineTo(cx + 3 * sc, cy + 3 * sc); g.stroke()
    if (snowy) poly([outline[1], outline[2], outline[3], [outline[4][0] - 3, outline[4][1] + 2], [cx + 4 * sc, cy - 14 * sc], [cx - 8 * sc, cy - 12 * sc]], '#f4f8fd', INK, 1.4)
    if (!snowy && rnd() < 0.4) { // moss tuft
      g.strokeStyle = '#557826'; g.lineWidth = 1.6
      g.beginPath(); g.moveTo(cx - 14 * sc, cy); g.lineTo(cx - 12 * sc, cy - 5); g.lineTo(cx - 10 * sc, cy); g.stroke()
    }
  }

  function drawReeds(x: number, y: number) {
    const [cx, cy] = C(x, y)
    for (let k = 0; k < 5; k++) {
      const rx = cx + (k - 2) * 4 + (rnd() - 0.5) * 3, h = 14 + rnd() * 10
      g.strokeStyle = INK; g.lineWidth = 3.2
      g.beginPath(); g.moveTo(rx, cy + 2); g.lineTo(rx + 1, cy - h); g.stroke()
      g.strokeStyle = '#6f9a32'; g.lineWidth = 1.6
      g.beginPath(); g.moveTo(rx, cy + 2); g.lineTo(rx + 1, cy - h); g.stroke()
      if (k % 2 === 0) ellipse(rx + 1, cy - h - 2, 2, 4.5, '#7a4a28', INK, 1.2)
    }
  }

  function shadow(cx: number, cy: number, rx: number) {
    g.save(); g.globalAlpha = 0.28; ellipse(cx, cy + 2, rx, rx * 0.42, '#1d2a10', null); g.restore()
  }

  function flower(fx: number, fy: number, r: number, col: string) {
    g.fillStyle = col; g.strokeStyle = INK; g.lineWidth = 1
    for (let k = 0; k < 5; k++) {
      const a = (k / 5) * Math.PI * 2
      g.beginPath(); g.arc(fx + Math.cos(a) * r * 0.8, fy + Math.sin(a) * r * 0.6, r * 0.55, 0, Math.PI * 2); g.fill(); g.stroke()
    }
    circle(fx, fy, r * 0.4, '#f5d76e')
  }

  function sprout(cx: number, cy: number) {
    g.strokeStyle = INK; g.lineWidth = 1.2
    ellipse(cx - 4, cy - 3, 4, 2.4, '#5f8a2a', INK, 1.2)
    ellipse(cx + 4, cy - 4, 4, 2.4, '#6f9a32', INK, 1.2)
  }

  // scalloped canopy: a ring of overlapping circles with a thick outline and "curl" details
  function canopy(cx: number, cy: number, rx: number, ry: number, pal: string[]) {
    const [base, dark, light] = pal
    const blobs: [number, number, number][] = []
    const n = 9
    for (let k = 0; k < n; k++) {
      const a = (k / n) * Math.PI * 2
      blobs.push([cx + Math.cos(a) * rx * 0.62, cy + Math.sin(a) * ry * 0.62, Math.min(rx, ry) * (0.48 + rnd() * 0.08)])
    }
    blobs.push([cx, cy, Math.min(rx, ry) * 0.7])
    for (const [bx, by, r] of blobs) circle(bx, by, r + LW + 0.6, INK)       // outline pass
    for (const [bx, by, r] of blobs) circle(bx, by, r, dark)                // shadow tone
    for (const [bx, by, r] of blobs) circle(bx - r * 0.12, by - r * 0.16, r * 0.86, base)
    circle(cx - rx * 0.28, cy - ry * 0.3, Math.min(rx, ry) * 0.38, light)   // highlight
    // curls ("3"/"ε" strokes) like hand-drawn foliage
    g.strokeStyle = dark; g.lineWidth = 1.6
    for (let k = 0; k < 5; k++) {
      const px = cx + (rnd() - 0.5) * rx * 1.1, py = cy + (rnd() - 0.4) * ry * 1.0
      g.beginPath(); g.arc(px, py, 3, Math.PI * 0.9, Math.PI * 1.9); g.stroke()
      g.beginPath(); g.arc(px + 5, py, 3, Math.PI * 0.9, Math.PI * 1.9); g.stroke()
    }
  }

  function drawTree(x: number, y: number, big: boolean, autumn: boolean, snowy = false) {
    const [cx, cy] = C(x, y)
    const sc = (big ? 1.55 : 1.2) * (0.88 + rnd() * 0.24)
    const isPine = snowy || (!autumn && rnd() < 0.22)
    shadow(cx, cy, 18 * sc)
    if (isPine) return drawPine(cx, cy, sc, snowy)
    const PALS: Record<string, string[]> = {
      green: ['#5e7b2b', '#465d1f', '#7a9a3a'],
      olive: ['#5a6326', '#424a1b', '#727d33'],
      lime: ['#7fa03c', '#62802c', '#9dbd55'],
      magenta: ['#b04a7c', '#86325c', '#cf6c9c'],
      orange: ['#e3a335', '#bf7f20', '#f3c45c'],
    }
    const name = autumn ? pick(['orange', 'magenta', 'orange']) : pick(['green', 'green', 'olive', 'olive', 'lime', 'magenta'])
    const trunkH = 22 * sc
    const trunkCol = name === 'orange' ? '#c9a46a' : name === 'magenta' ? '#7a3a5c' : '#8a5a2e'
    // trunk
    poly([[cx - 4 * sc, cy], [cx + 4 * sc, cy], [cx + 3.4 * sc, cy - trunkH], [cx - 3.4 * sc, cy - trunkH]], trunkCol)
    canopy(cx, cy - trunkH - 16 * sc, 22 * sc, 24 * sc, PALS[name])
  }

  function drawPine(cx: number, cy: number, sc: number, snowy = false) {
    poly([[cx - 3 * sc, cy], [cx + 3 * sc, cy], [cx + 3 * sc, cy - 10 * sc], [cx - 3 * sc, cy - 10 * sc]], '#7a4f2a')
    const tiers = [[26, 10, 30], [21, 26, 26], [15, 40, 22]]
    for (const [hw, base, hgt] of tiers) {
      const by = cy - base * sc
      poly([[cx - hw * sc, by], [cx + hw * sc, by], [cx, by - hgt * sc]], snowy ? '#3f5a34' : '#4f6a27')
      poly([[cx, by - hgt * sc + 3], [cx + hw * sc - 3, by - 1], [cx + 2, by - 1]], '#3c5320', null)
      if (snowy) poly([[cx - hw * sc * 0.45, by - hgt * sc * 0.55], [cx, by - hgt * sc], [cx + hw * sc * 0.45, by - hgt * sc * 0.55], [cx, by - hgt * sc * 0.45]], '#f4f8fd', INK, 1.4)
      g.strokeStyle = '#3c5320'; g.lineWidth = 1.4
      g.beginPath(); g.moveTo(cx - 6, by - 6); g.lineTo(cx - 3, by - 3); g.lineTo(cx, by - 6); g.stroke()
    }
  }

  function drawBush(x: number, y: number) {
    const [cx, cy] = C(x, y)
    shadow(cx, cy, 15)
    canopy(cx, cy - 10, 15, 11, pick([['#4f6e25', '#3b5419', '#6a8c34'], ['#5e7b2b', '#465d1f', '#7a9a3a']]))
    if (rnd() < 0.75) {
      const col = pick(['#6ec3f0', '#e86aa8', '#f08a30', '#f4ecc8', '#d83a3a'])
      for (let k = 0; k < 6; k++) flower(cx + (rnd() - 0.5) * 22, cy - 10 + (rnd() - 0.5) * 14, 2.6, col)
    }
  }

  function drawMushroom(x: number, y: number) {
    const [cx, cy] = C(x, y)
    for (const [dx, sz] of [[-6, 1], [5, 0.75]] as const) {
      poly([[cx + dx - 2, cy], [cx + dx + 2, cy], [cx + dx + 2, cy - 6 * sz], [cx + dx - 2, cy - 6 * sz]], '#f1e6cf')
      g.beginPath(); g.ellipse(cx + dx, cy - 6 * sz, 7 * sz, 5 * sz, 0, Math.PI, 0); g.closePath()
      g.fillStyle = '#d23b3b'; g.fill(); g.strokeStyle = INK; g.lineWidth = 1.6; g.stroke()
      circle(cx + dx - 2 * sz, cy - 8 * sz, 1.4, '#fff')
    }
  }

  function drawHouse(o: Extract<Obj, { kind: 'house' }>) {
    const { x, y, w, h, tall } = o
    // footprint: keep a one-tile yard at the back so the building isn't a huge block
    const fx = x, fy = y + (h - 2), fw = w, fh = 2
    const wallH = tall ? 58 : 42
    const roofH = 30
    const up = (p: Pt, dz: number): Pt => [p[0], p[1] - dz]
    const B = P(fx + fw, fy), Cc = P(fx + fw, fy + fh), D = P(fx, fy + fh)
    const WALL = o.wall === 'stone' ? ['#b9b1c9', '#988fae'] : ['#c4874f', '#9c6636']
    const ROOF = o.roof === 'red' ? ['#c0503d', '#8f3326', '#d8705a'] : ['#5b76a3', '#3e5379', '#7b97c4']
    shadow(...C(fx + fw / 2 - 0.5, fy + fh / 2 - 0.5), 70)
    // walls: front-left face (D->Cc) and front-right face (Cc->B)
    poly([D, Cc, up(Cc, wallH), up(D, wallH)], WALL[0])
    poly([Cc, B, up(B, wallH), up(Cc, wallH)], WALL[1])
    // brick / plank lines
    g.strokeStyle = 'rgba(42,19,48,0.35)'; g.lineWidth = 1
    for (let k = 1; k < (tall ? 6 : 4); k++) {
      const dz = (wallH / (tall ? 6 : 4)) * k
      const p1 = up(D, dz), p2 = up(Cc, dz), p3 = up(B, dz)
      g.beginPath(); g.moveTo(p1[0], p1[1]); g.lineTo(p2[0], p2[1]); g.lineTo(p3[0], p3[1]); g.stroke()
    }
    // door + windows on the front-left face (faces the street)
    const along = (t: number, dz: number): Pt => [D[0] + (Cc[0] - D[0]) * t, D[1] + (Cc[1] - D[1]) * t - dz]
    const face = (t0: number, t1: number, z0: number, z1: number, fill: string) =>
      poly([along(t0, z0), along(t1, z0), along(t1, z1), along(t0, z1)], fill)
    face(0.42, 0.58, 0, 24, '#6b3a1f')
    circle(...along(0.55, 11), 1.4, '#f3c45c')
    face(0.12, 0.28, 16, 30, '#ffd47a'); face(0.72, 0.88, 16, 30, '#ffd47a')
    if (tall) { face(0.12, 0.28, 38, 50, '#ffd47a'); face(0.72, 0.88, 38, 50, '#ffd47a'); face(0.42, 0.58, 38, 50, '#ffd47a') }
    // window panes on the right face
    const alongR = (t: number, dz: number): Pt => [Cc[0] + (B[0] - Cc[0]) * t, Cc[1] + (B[1] - Cc[1]) * t - dz]
    poly([alongR(0.35, 16), alongR(0.65, 16), alongR(0.65, 30), alongR(0.35, 30)], '#e9bd5e')
    // gable roof, ridge along x
    const mY = fy + fh / 2
    const R1 = up(P(fx - 0.15, mY), wallH + roofH), R2 = up(P(fx + fw + 0.15, mY), wallH + roofH)
    const eA = up(P(fx - 0.15, fy - 0.15), wallH - 4), eB = up(P(fx + fw + 0.15, fy - 0.15), wallH - 4)
    const eC = up(P(fx + fw + 0.15, fy + fh + 0.15), wallH - 4), eD = up(P(fx - 0.15, fy + fh + 0.15), wallH - 4)
    poly([eA, eB, R2, R1], ROOF[1])                              // back slope
    poly([up(Cc, wallH), up(B, wallH), up(P(fx + fw, mY), wallH + roofH - 4)], WALL[1]) // gable end
    poly([eD, eC, R2, R1], ROOF[0])                              // front slope
    // shingle rows
    g.strokeStyle = ROOF[1]; g.lineWidth = 1.6
    for (let k = 1; k < 4; k++) {
      const t = k / 4
      const l: Pt = [eD[0] + (R1[0] - eD[0]) * t, eD[1] + (R1[1] - eD[1]) * t]
      const r: Pt = [eC[0] + (R2[0] - eC[0]) * t, eC[1] + (R2[1] - eC[1]) * t]
      g.beginPath(); g.moveTo(l[0], l[1]); g.lineTo(r[0], r[1]); g.stroke()
    }
    g.strokeStyle = ROOF[2]; g.lineWidth = 2
    g.beginPath(); g.moveTo(R1[0] + 2, R1[1] + 2); g.lineTo(R2[0] - 2, R2[1] + 2); g.stroke()
    // chimney
    const ch = up(P(fx + fw * 0.7, mY - 0.3), wallH + roofH - 6)
    poly([[ch[0] - 5, ch[1]], [ch[0] + 5, ch[1]], [ch[0] + 5, ch[1] - 16], [ch[0] - 5, ch[1] - 16]], '#8a7e96')
    // back yard (the unused footprint rows) gets a little garden
    for (let yy = y; yy < fy; yy++) for (let xx = x; xx < x + w; xx++) {
      const [gx, gy] = C(xx, yy)
      if (rnd() < 0.6) flower(gx + (rnd() - 0.5) * 20, gy, 2.6, pick(['#e86aa8', '#f2c14e', '#6ec3f0']))
    }
  }

  function drawFence(x: number, y: number, len: number, dir: 'h' | 'v') {
    const pts: Pt[] = []
    for (let i = 0; i <= len; i++) pts.push(dir === 'h' ? P(x + i, y + 0.5) : P(x + 0.5, y + i))
    const rail = (dz: number) => {
      g.strokeStyle = INK; g.lineWidth = 5
      g.beginPath(); pts.forEach(([px, py], i) => (i ? g.lineTo(px, py - dz) : g.moveTo(px, py - dz))); g.stroke()
      g.strokeStyle = '#a8703c'; g.lineWidth = 2.6
      g.beginPath(); pts.forEach(([px, py], i) => (i ? g.lineTo(px, py - dz) : g.moveTo(px, py - dz))); g.stroke()
    }
    rail(8); rail(15)
    for (const [px, py] of pts) poly([[px - 3, py], [px + 3, py], [px + 3, py - 20], [px - 3, py - 20]], '#8a5a2e')
  }

  function drawProp(x: number, y: number, type: PropType) {
    const [cx, cy] = C(x, y)
    shadow(cx, cy, 12)
    switch (type) {
      case 'barrel': {
        poly([[cx - 9, cy - 2], [cx + 9, cy - 2], [cx + 9, cy - 22], [cx - 9, cy - 22]], '#a8683a')
        ellipse(cx, cy - 2, 9, 4, '#8a5229'); ellipse(cx, cy - 22, 9, 4, '#c0824f')
        g.strokeStyle = INK; g.lineWidth = 1.4
        for (const dz of [8, 16]) { g.beginPath(); g.ellipse(cx, cy - dz, 9, 4, 0, 0, Math.PI); g.stroke() }
        return
      }
      case 'bucket': {
        poly([[cx - 8, cy - 2], [cx + 8, cy - 2], [cx + 10, cy - 16], [cx - 10, cy - 16]], '#9a6a3c')
        ellipse(cx, cy - 16, 10, 4.5, '#5bb7e6')
        return
      }
      case 'sign': {
        poly([[cx - 2, cy], [cx + 2, cy], [cx + 2, cy - 24], [cx - 2, cy - 24]], '#7a4f2a')
        poly([[cx - 13, cy - 30], [cx + 13, cy - 22], [cx + 13, cy - 12], [cx - 13, cy - 20]], '#c08a52')
        g.strokeStyle = '#6b3a1f'; g.lineWidth = 1.4
        g.beginPath(); g.moveTo(cx - 8, cy - 23); g.lineTo(cx + 8, cy - 18); g.stroke()
        return
      }
      case 'hive': {
        ellipse(cx, cy - 10, 11, 12, '#e8b23a')
        g.strokeStyle = '#a8761c'; g.lineWidth = 1.6
        for (const dz of [-14, -8, -2]) { g.beginPath(); g.ellipse(cx, cy + dz + 2, 10, 3, 0, 0, Math.PI); g.stroke() }
        ellipse(cx, cy - 5, 3, 2.4, INK, null)
        return
      }
      case 'target': {
        poly([[cx - 2, cy], [cx + 2, cy], [cx + 2, cy - 14], [cx - 2, cy - 14]], '#7a4f2a')
        ellipse(cx, cy - 24, 12, 13, '#f3ecd8'); ellipse(cx, cy - 24, 8, 9, '#d23b3b', null); ellipse(cx, cy - 24, 4, 4.5, '#f3ecd8', null)
        circle(cx, cy - 24, 1.6, '#d23b3b')
        return
      }
      case 'cart': {
        poly([[cx - 16, cy - 10], [cx + 12, cy - 2], [cx + 12, cy - 16], [cx - 16, cy - 24]], '#a8703c')
        ellipse(cx - 8, cy - 6, 6, 6, '#6b4526'); ellipse(cx + 8, cy - 1, 6, 6, '#6b4526')
        ellipse(cx - 2, cy - 22, 10, 4, '#e3a335', INK, 1.4)
        return
      }
      case 'well': {
        ellipse(cx, cy - 4, 18, 9, '#8a7e96'); ellipse(cx, cy - 10, 18, 9, '#a59bb4'); ellipse(cx, cy - 10, 12, 6, '#2f5f8f')
        poly([[cx - 16, cy - 10], [cx - 13, cy - 10], [cx - 13, cy - 40], [cx - 16, cy - 40]], '#7a4f2a')
        poly([[cx + 13, cy - 10], [cx + 16, cy - 10], [cx + 16, cy - 40], [cx + 13, cy - 40]], '#7a4f2a')
        poly([[cx - 22, cy - 38], [cx, cy - 52], [cx + 22, cy - 38]], '#c0503d')
        return
      }
      case 'log': {
        poly([[cx - 14, cy - 4], [cx + 10, cy + 4], [cx + 10, cy - 6], [cx - 14, cy - 14]], '#8a5a2e')
        ellipse(cx + 10, cy - 1, 4, 5, '#d8b07a')
        return
      }
      case 'chest': {
        poly([[cx - 11, cy - 2], [cx + 11, cy - 2], [cx + 11, cy - 14], [cx - 11, cy - 14]], '#9c6636')
        poly([[cx - 11, cy - 14], [cx + 11, cy - 14], [cx + 9, cy - 20], [cx - 9, cy - 20]], '#b8783f')
        poly([[cx - 2, cy - 12], [cx + 2, cy - 12], [cx + 2, cy - 6], [cx - 2, cy - 6]], '#f3c45c', INK, 1)
        return
      }
      case 'table': {
        ellipse(cx, cy - 14, 15, 7, '#b8783f')
        poly([[cx - 2, cy - 14], [cx + 2, cy - 14], [cx + 2, cy], [cx - 2, cy]], '#7a4f2a')
        return
      }
      case 'stool': {
        ellipse(cx, cy - 8, 7, 3.5, '#b8783f')
        poly([[cx - 1.5, cy - 8], [cx + 1.5, cy - 8], [cx + 1.5, cy], [cx - 1.5, cy]], '#7a4f2a')
        return
      }
      case 'anvil': {
        poly([[cx - 6, cy], [cx + 6, cy], [cx + 4, cy - 8], [cx - 4, cy - 8]], '#5b5468')
        poly([[cx - 14, cy - 8], [cx + 12, cy - 8], [cx + 8, cy - 14], [cx - 10, cy - 14]], '#7d7690')
        return
      }
      case 'campfire': {
        for (let k = 0; k < 7; k++) {
          const a = (k / 7) * Math.PI * 2
          ellipse(cx + Math.cos(a) * 13, cy + Math.sin(a) * 6, 4, 3, '#8a7e96', INK, 1.2)
        }
        poly([[cx - 9, cy + 1], [cx + 9, cy - 3], [cx + 9, cy + 1], [cx - 9, cy + 5]], '#7a4f2a')
        poly([[cx - 8, cy], [cx - 3, cy - 22], [cx + 1, cy - 12], [cx + 5, cy - 26], [cx + 9, cy]], '#f08a30')
        poly([[cx - 4, cy - 1], [cx - 1, cy - 13], [cx + 2, cy - 8], [cx + 5, cy - 15], [cx + 6, cy - 1]], '#f8d24a', null)
        g.save(); g.globalCompositeOperation = 'lighter'
        const gr = g.createRadialGradient(cx, cy - 8, 0, cx, cy - 8, 70)
        gr.addColorStop(0, 'rgba(255,170,60,0.35)'); gr.addColorStop(1, 'rgba(255,170,60,0)')
        g.fillStyle = gr; g.fillRect(cx - 70, cy - 78, 140, 140); g.restore()
        return
      }
      case 'tent': {
        const L: Pt = [cx - 22, cy + 2], R: Pt = [cx + 22, cy + 2], Bk: Pt = [cx + 8, cy - 10], Tp: Pt = [cx - 4, cy - 34], Tb: Pt = [cx + 14, cy - 40]
        poly([R, Bk, Tb, Tp], '#b8a47a')                     // side panel
        poly([L, R, Tp], '#e2cf9e')                           // front
        poly([[cx - 6, cy + 2], [cx + 4, cy + 2], [cx - 2, cy - 18]], '#5a3a26')   // doorway
        g.strokeStyle = '#c0503d'; g.lineWidth = 2.4
        g.beginPath(); g.moveTo(Tp[0], Tp[1]); g.lineTo(Tb[0], Tb[1]); g.stroke()
        return
      }
      case 'stump': {
        poly([[cx - 10, cy - 2], [cx + 10, cy - 2], [cx + 9, cy - 12], [cx - 9, cy - 12]], '#8a5a2e')
        ellipse(cx, cy - 12, 9.5, 4.5, '#d8b07a')
        g.strokeStyle = '#a8803f'; g.lineWidth = 1
        g.beginPath(); g.ellipse(cx, cy - 12, 5, 2.3, 0, 0, Math.PI * 2); g.stroke()
        return
      }
      case 'boat': {
        const by = cy + 6
        poly([[cx - 26, by - 6], [cx + 26, by - 6], [cx + 18, by + 6], [cx - 18, by + 6]], '#9c6636')
        poly([[cx - 22, by - 6], [cx + 22, by - 6], [cx + 18, by - 2], [cx - 18, by - 2]], '#6b3f1f', null)
        g.strokeStyle = '#c99a62'; g.lineWidth = 2
        g.beginPath(); g.moveTo(cx - 6, by - 4); g.lineTo(cx - 6, by - 1); g.moveTo(cx + 8, by - 4); g.lineTo(cx + 8, by - 1); g.stroke()
        g.strokeStyle = INK; g.lineWidth = 2.4
        g.beginPath(); g.moveTo(cx + 4, by - 4); g.lineTo(cx + 24, by - 18); g.stroke()
        return
      }
      case 'crate': {
        poly([[cx - 11, cy - 4], [cx, cy + 2], [cx, cy - 12], [cx - 11, cy - 18]], '#b47a42')
        poly([[cx, cy + 2], [cx + 11, cy - 4], [cx + 11, cy - 18], [cx, cy - 12]], '#93602f')
        poly([[cx - 11, cy - 18], [cx, cy - 12], [cx + 11, cy - 18], [cx, cy - 24]], '#cf9658')
        g.strokeStyle = '#6b3f1f'; g.lineWidth = 1.2
        g.beginPath(); g.moveTo(cx - 11, cy - 4); g.lineTo(cx, cy - 12); g.moveTo(cx + 11, cy - 4); g.lineTo(cx, cy - 12); g.stroke()
        return
      }
      // ---------------------------------------------------------- activity stations (bigger than props)
      case 'archery': {
        // a straw butt on an A-frame stand, target face toward the camera, two arrows already in it
        line(cx - 14, cy + 2, cx - 6, cy - 30, '#7a4f2a', 3)
        line(cx + 14, cy + 2, cx + 6, cy - 30, '#7a4f2a', 3)
        ellipse(cx, cy - 34, 20, 21, '#d9b65c')                     // straw
        ellipse(cx, cy - 34, 16, 17, '#f3ecd8', null)
        ellipse(cx, cy - 34, 12, 12.5, '#d23b3b', null)
        ellipse(cx, cy - 34, 8, 8.4, '#3a7bd5', null)
        ellipse(cx, cy - 34, 4, 4.2, '#f2c230', null)
        for (const [ax, ay, ex, ey] of [[-3, -38, -16, -46], [5, -29, 17, -33]]) {
          line(cx + ax, cy + ay, cx + ex, cy + ey, '#a8703c', 1.6)
          poly([[cx + ex, cy + ey - 3], [cx + ex + (ex < 0 ? -5 : 5), cy + ey], [cx + ex, cy + ey + 3]], '#f3ecd8', INK, 1)
        }
        return
      }
      case 'cauldron': {
        // a black pot on a little fire, bubbling; coloured bottles waiting beside it
        poly([[cx - 6, cy + 2], [cx - 2, cy - 10], [cx + 2, cy - 4], [cx + 6, cy - 12], [cx + 9, cy + 2]], '#f08a30')
        line(cx - 15, cy + 2, cx - 11, cy - 10, '#3a3346', 2)
        line(cx + 15, cy + 2, cx + 11, cy - 10, '#3a3346', 2)
        ellipse(cx, cy - 18, 18, 14, '#3a3346')                     // pot
        ellipse(cx, cy - 27, 17, 6.5, '#2b2536')                    // rim
        ellipse(cx, cy - 27, 13.5, 4.6, '#7ee05a', null)            // brew
        for (const [bx, by, r] of [[-5, -29, 2.6], [4, -28, 2], [0, -34, 1.8], [7, -36, 1.4]]) {
          circle(cx + bx, cy + by, r, '#c8f7a8')
        }
        const bottles = ['#d23b3b', '#3a7bd5', '#f2c230', '#9b59d0']
        bottles.forEach((col, k) => {
          const bx = cx + 22 + k * 7, by = cy - 2 + k * 3.5
          rr(bx - 3, by - 11, 6, 10, 2, col, INK, 1.2)
          rr(bx - 1.4, by - 15, 2.8, 4, 1, '#c9b08a', INK, 1)
        })
        g.save(); g.globalCompositeOperation = 'lighter'
        const gr = g.createRadialGradient(cx, cy - 20, 0, cx, cy - 20, 48)
        gr.addColorStop(0, 'rgba(126,224,90,0.28)'); gr.addColorStop(1, 'rgba(126,224,90,0)')
        g.fillStyle = gr; g.fillRect(cx - 48, cy - 68, 96, 96); g.restore()
        return
      }
      case 'bell': {
        // a golden bell hanging from a wooden frame, with its pull-rope
        line(cx - 18, cy + 2, cx - 18, cy - 58, '#7a4f2a', 3.4)
        line(cx + 18, cy + 2, cx + 18, cy - 58, '#7a4f2a', 3.4)
        poly([[cx - 24, cy - 56], [cx + 24, cy - 56], [cx + 24, cy - 62], [cx - 24, cy - 62]], '#a8703c')
        poly([[cx - 26, cy - 62], [cx, cy - 72], [cx + 26, cy - 62]], '#c0503d')
        line(cx, cy - 56, cx, cy - 50, '#5b5468', 1.4)
        poly([[cx - 6, cy - 50], [cx + 6, cy - 50], [cx + 9, cy - 34], [cx + 13, cy - 26], [cx - 13, cy - 26], [cx - 9, cy - 34]], '#f2c230')
        ellipse(cx, cy - 26, 13, 3.6, '#d49a1c')
        circle(cx, cy - 23, 2.4, '#8a6514')
        poly([[cx - 3, cy - 46], [cx - 1, cy - 46], [cx - 4, cy - 31], [cx - 6, cy - 31]], '#fbe58a', null)   // shine
        g.strokeStyle = '#c9b08a'; g.lineWidth = 1.6
        g.beginPath(); g.moveTo(cx + 2, cy - 22); g.quadraticCurveTo(cx + 8, cy - 10, cx + 4, cy - 2); g.stroke()
        return
      }
      case 'bow': case 'tool': {
        g.strokeStyle = INK; g.lineWidth = 4
        g.beginPath(); g.moveTo(cx - 8, cy - 2); g.lineTo(cx + 8, cy - 18); g.stroke()
        g.strokeStyle = '#a8703c'; g.lineWidth = 2
        g.beginPath(); g.moveTo(cx - 8, cy - 2); g.lineTo(cx + 8, cy - 18); g.stroke()
        poly([[cx + 6, cy - 20], [cx + 13, cy - 22], [cx + 10, cy - 15]], '#9aa3b5', INK, 1.2)
        return
      }
    }
  }

  // ------------------------------------------------------------------ heroes (chibi, outlined)
  // Each hero is painted in nine views x three walk frames. View v faces v * 22.5 degrees from
  // "toward the camera" round to "away from the camera" via the screen-left; mirroring views 1-7
  // gives the right-hand side, so 16 directions are covered:
  //   0 S   1 SSW   2 SW   3 WSW   4 W (profile)   5 WNW   6 NW   7 NNW   8 N (back)
  //   step 0 = standing, step 1 / -1 = left / right foot forward
  //   (the current view lives in `heroView`, declared at the top so it exists before any painting)
  function rr(x: number, y: number, w: number, h: number, r: number, fill: string, stroke: string | null = INK, lw = LW) {
    g.beginPath(); g.roundRect(x, y, w, h, r); g.fillStyle = fill; g.fill()
    if (stroke) { g.strokeStyle = stroke; g.lineWidth = lw; g.stroke() }
  }
  function line(x1: number, y1: number, x2: number, y2: number, col: string, w: number) {
    g.strokeStyle = INK; g.lineWidth = w + 2.4
    g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke()
    g.strokeStyle = col; g.lineWidth = w
    g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke()
  }
  function face(cx: number, hy: number) {
    // eyes with a white glint, blush, tiny smile (cx is already shifted toward the facing side)
    if (heroView === 3) {
      // nearly side-on: the far eye is squashed and tucked toward the near one
      ellipse(cx - 3.2, hy + 1, 1.9, 2.8, INK, null); circle(cx - 3.6, hy - 0.2, 0.8, '#ffffff')
      ellipse(cx + 3.4, hy + 1, 1.2, 2.6, INK, null)
      g.save(); g.globalAlpha = 0.45; ellipse(cx + 6.5, hy + 5, 2.4, 1.6, '#ef7f8f', null); g.restore()
      g.strokeStyle = INK; g.lineWidth = 1.4
      g.beginPath(); g.arc(cx - 1.5, hy + 5.2, 2, 0.2 * Math.PI, 0.85 * Math.PI); g.stroke()
      return
    }
    if (heroView === 4) {
      // side profile: one eye, cheek and mouth toward the front, a little nose bump
      ellipse(cx - 1, hy + 1, 1.9, 2.8, INK, null)
      circle(cx - 1.4, hy - 0.2, 0.8, '#ffffff')
      g.save(); g.globalAlpha = 0.45; ellipse(cx + 3.5, hy + 5, 2.6, 1.6, '#ef7f8f', null); g.restore()
      g.strokeStyle = INK; g.lineWidth = 1.4
      g.beginPath(); g.arc(cx - 3, hy + 5.5, 1.8, 0.3 * Math.PI, 0.9 * Math.PI); g.stroke()
      g.beginPath(); g.moveTo(cx - 6.2, hy); g.quadraticCurveTo(cx - 8.6, hy + 2.5, cx - 6.4, hy + 3.4); g.stroke()
      return
    }
    for (const sx of [-4.2, 4.2]) {
      ellipse(cx + sx, hy + 1, 1.9, 2.8, INK, null)
      circle(cx + sx - 0.4, hy - 0.2, 0.8, '#ffffff')
    }
    g.save(); g.globalAlpha = 0.45
    ellipse(cx - 7.5, hy + 5, 2.6, 1.6, '#ef7f8f', null); ellipse(cx + 7.5, hy + 5, 2.6, 1.6, '#ef7f8f', null)
    g.restore()
    g.strokeStyle = INK; g.lineWidth = 1.4
    g.beginPath(); g.arc(cx, hy + 5, 2.2, 0.15 * Math.PI, 0.85 * Math.PI); g.stroke()
  }
  function legs(cx: number, by: number, step: number, pants: string, boots: string) {
    const lL = step === 1 ? 3.5 : 0, lR = step === -1 ? 3.5 : 0     // the lifted foot
    // the more side-on the view, the more the legs stride forward / back instead of just lifting
    const sL = -step * 3.5 * Math.sin((heroView * Math.PI) / 8), sR = -sL
    rr(cx - 7 + sL, by - 15 - lL, 6, 13, 2.5, pants)
    rr(cx + 1 + sR, by - 15 - lR, 6, 13, 2.5, pants)
    rr(cx - 8 + sL, by - 5 - lL, 8, 6, 2.5, boots)
    rr(cx + sR, by - 5 - lR, 8, 6, 2.5, boots)
  }
  function torso(cx: number, by: number, fill: string, belt: string | null, back = false) {
    poly([[cx - 10, by - 13], [cx + 10, by - 13], [cx + 9, by - 33], [cx - 9, by - 33]], fill)
    if (belt) {
      rr(cx - 10, by - 18, 20, 4, 1.5, belt, INK, 1.6)
      if (!back) rr(cx - 4.5, by - 18.5, 5, 5, 1, '#e8c15a', INK, 1.4)
    }
  }
  function arm(ax: number, ay: number, sleeve: string, hand: string, handR = 3.6) {
    ellipse(ax, ay, 4.2, 8, sleeve)
    ellipse(ax, ay + 8, handR, handR, hand)
  }
  function star(x: number, y: number) {
    g.fillStyle = '#f8e37a'; g.beginPath()
    for (let k = 0; k < 10; k++) { const a = -Math.PI / 2 + (k * Math.PI) / 5, r = k % 2 ? 1.6 : 3.8; g.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r) }
    g.closePath(); g.fill(); g.strokeStyle = INK; g.lineWidth = 1; g.stroke()
  }

  function drawHero(x: number, y: number, i: number, marker: boolean, view = 1, step = 0) {
    heroView = view
    const hero = HEROES[i]
    const [cx, cy] = C(x, y)
    const back = view >= 5
    const turn = Math.sin((view * Math.PI) / 8)  // 0 facing the camera / away, 1 side-on
    const by = cy + (step ? -1.5 : 0)   // body bobs up on stepping frames
    const HY = by - 47                  // head centre
    const fx = back ? 0 : -6 * turn     // face slides toward the screen-left as the hero turns
    const bx = back ? 3.5 * turn : 0    // back views: back-of-head details slide right
    const sw = step * 2.5               // arm swing
    // team ring + shadow on the ground
    ellipse(cx, cy + 1, 19, 8, 'rgba(0,0,0,0)', INK, 5)
    ellipse(cx, cy + 1, 19, 8, 'rgba(0,0,0,0)', hero.css, 3)
    shadow(cx, cy, 13)

    switch (hero.name) {
      case 'Mage': {
        const staff = () => {
          line(cx + 15, by + 1 - sw, cx + 15, by - 58 - sw, '#8a5a2e', 3)
          g.save(); g.globalCompositeOperation = 'lighter'
          const gr = g.createRadialGradient(cx + 15, by - 63 - sw, 0, cx + 15, by - 63 - sw, 22)
          gr.addColorStop(0, 'rgba(120,230,255,0.75)'); gr.addColorStop(1, 'rgba(120,230,255,0)')
          g.fillStyle = gr; g.fillRect(cx - 10, by - 88 - sw, 50, 50); g.restore()
          ellipse(cx + 15, by - 63 - sw, 5.5, 5.5, '#6fe3f7'); circle(cx + 13.5, by - 65 - sw, 1.8, '#ffffff')
        }
        if (!back) staff()
        // long robe; the hem sways with the step
        const hem = step * 2
        poly([[cx - 14 + hem, by + 1], [cx + 14 + hem, by + 1], [cx + 9, by - 33], [cx - 9, by - 33]], '#c8423c')
        poly([[cx - 14 + hem, by + 1], [cx + 14 + hem, by + 1], [cx + 13 + hem, by - 4], [cx - 13 + hem, by - 4]], '#f0c24e', INK, 1.6)
        if (!back) line(cx + fx, by - 4, cx + fx, by - 31, '#f0c24e', 2)
        arm(cx - 12, by - 24 + sw, '#a8322e', SKIN)
        arm(cx + 12, by - 24 - sw, '#a8322e', SKIN)
        if (back) staff()
        if (back) { ellipse(cx, HY, 12.5, 12, '#e6e1f0'); g.strokeStyle = '#b9b2cc'; g.lineWidth = 1.4; g.beginPath(); g.moveTo(cx - 5 + bx, HY - 4); g.lineTo(cx - 4 + bx, HY + 9); g.moveTo(cx + 4 + bx, HY - 4); g.lineTo(cx + 5 + bx, HY + 9); g.stroke() }
        else { ellipse(cx, HY, 12.5, 12, SKIN); face(cx + fx, HY) }
        // pointed hat with a bent tip
        ellipse(cx, HY - 8, 18, 5.5, '#8e2c3a')
        poly([[cx - 11, HY - 9], [cx + 11, HY - 9], [cx + 5, HY - 28], [cx + 13, HY - 38], [cx - 1, HY - 31]], '#a8323f')
        rr(cx - 11, HY - 13, 22, 4.5, 1.5, '#f0c24e', INK, 1.6)
        if (!back) star(cx - 1 + fx, HY - 21)
        break
      }
      case 'Knight': {
        const shield = (sx: number, sy: number) => {
          poly([[sx - 7, sy - 8], [sx + 7, sy - 8], [sx + 7, sy + 8], [sx, sy + 16], [sx - 7, sy + 8]], '#3b6fd6')
          line(sx, sy - 5, sx, sy + 12, '#f0c24e', 2); line(sx - 5, sy + 1, sx + 5, sy + 1, '#f0c24e', 2)
        }
        legs(cx, by, step, '#5b6476', '#3b3346')
        if (back) {
          line(cx + 13, by - 16 - sw, cx + 13, by - 54 - sw, '#e6ebf2', 3.2)       // sword raised, seen from behind
          torso(cx, by, '#aab4c4', '#4a3b2e', true)
          arm(cx - 12, by - 25 + sw, '#8f9aae', '#8f9aae')
          arm(cx + 12, by - 25 - sw, '#8f9aae', '#8f9aae')
          shield(cx, by - 27)                                                       // slung on the back
          ellipse(cx, HY, 13, 12.5, '#b9c3d2')
          g.strokeStyle = '#8f9aae'; g.lineWidth = 1.6
          g.beginPath(); g.moveTo(cx - 11, HY + 3); g.quadraticCurveTo(cx, HY + 7, cx + 11, HY + 3); g.stroke()
        } else {
          torso(cx, by, '#aab4c4', null)
          poly([[cx - 7 + fx, by - 13], [cx + 7 + fx, by - 13], [cx + 6 + fx, by - 31], [cx - 6 + fx, by - 31]], '#3b6fd6', INK, 1.8)   // tabard
          line(cx - 3 + fx, by - 22, cx + 3 + fx, by - 22, '#f0c24e', 1.6); line(cx + fx, by - 26, cx + fx, by - 17, '#f0c24e', 1.6)
          line(cx + 13, by - 16 - sw, cx + 13, by - 54 - sw, '#e6ebf2', 3.2)
          rr(cx + 7, by - 20 - sw, 12, 3.6, 1.2, '#f0c24e', INK, 1.4)
          arm(cx + 12, by - 25 - sw, '#8f9aae', '#8f9aae')
          arm(cx - 12, by - 25 + sw, '#8f9aae', '#8f9aae')
          shield(cx - 16, by - 25 + sw)
          ellipse(cx, HY, 13, 12.5, '#b9c3d2')
          if (view >= 3) {    // (near) profile: short visor at the front of the helmet
            rr(cx - 13.5, HY - 2, 13, 7, 2.5, '#3a3448', INK, 1.6)
            circle(cx - 8, HY + 1.5, 1.6, '#8fd6ff')
          } else {
            rr(cx - 11 + fx, HY - 2, 22, 7, 2.5, '#3a3448', INK, 1.6)
            circle(cx - 4.5 + fx, HY + 1.5, 1.6, '#8fd6ff'); circle(cx + 4.5 + fx, HY + 1.5, 1.6, '#8fd6ff')
          }
          line(cx + fx, HY - 12, cx + fx, HY - 3, '#8f9aae', 1.6)
        }
        poly([[cx - 2, HY - 12], [cx + 3, HY - 25], [cx + 13, HY - 22], [cx + 6, HY - 11]], '#e24b4b')   // plume
        break
      }
      case 'Ranger': {
        const bowAndQuiver = () => {
          g.strokeStyle = INK; g.lineWidth = 5; g.beginPath(); g.arc(cx + 4, by - 30, 22, -0.95 * Math.PI, -0.1 * Math.PI); g.stroke()
          g.strokeStyle = '#a0682f'; g.lineWidth = 2.6; g.beginPath(); g.arc(cx + 4, by - 30, 22, -0.95 * Math.PI, -0.1 * Math.PI); g.stroke()
          rr(cx + 6, by - 46, 7, 18, 2, '#7a4a28', INK, 1.6)
          for (const ax of [7.5, 10, 12]) line(cx + ax, by - 46, cx + ax, by - 51, '#f2f2f2', 1)
        }
        if (!back) {
          poly([[cx - 13, by - 1], [cx + 13, by - 1], [cx + 10, by - 34], [cx - 10, by - 34]], '#2f5a2c')   // cloak behind
          bowAndQuiver()
        }
        legs(cx, by, step, '#6b4a2e', '#4a2f1e')
        torso(cx, by, '#4c9a3e', '#6b3f1f', back)
        arm(cx - 12, by - 24 + sw, '#3f8233', SKIN)
        arm(cx + 12, by - 24 - sw, '#3f8233', SKIN)
        if (back) {
          poly([[cx - 13, by - 3], [cx + 13, by - 3], [cx + 10, by - 34], [cx - 10, by - 34]], '#2f5a2c')  // cloak over the back
          bowAndQuiver()
          ellipse(cx, HY - 1, 15, 14.5, '#2f7a34')
          poly([[cx - 4, HY - 14], [cx + 4, HY - 14], [cx + 2, HY - 22]], '#2f7a34')
          g.strokeStyle = '#25632a'; g.lineWidth = 1.6
          g.beginPath(); g.moveTo(cx + bx, HY - 12); g.lineTo(cx + 1 + bx, HY + 12); g.stroke()
        } else {
          ellipse(cx, HY - 1, 15, 14.5, '#2f7a34')
          poly([[cx - 4, HY - 14], [cx + 4, HY - 14], [cx + 2, HY - 22]], '#2f7a34')
          ellipse(cx + fx, HY + 2, 10.5, 9.5, SKIN, INK, 1.8)
          rr(cx - 9 + fx, HY - 6, 18, 4, 2, '#7a4a28', null)  // fringe
          face(cx + fx, HY + 3)
        }
        break
      }
      default: { // Brawler
        legs(cx, by, step, '#41406a', '#3b2a22')
        ellipse(cx - 13, by - 25 + sw, 5.5, 9, SKIN)
        ellipse(cx + 13, by - 25 - sw, 5.5, 9, SKIN)
        torso(cx, by, '#f1b42c', '#4a3b2e', back)
        if (!back) poly([[cx - 9, by - 33], [cx - 4 + fx, by - 33], [cx + fx, by - 28], [cx + 4 + fx, by - 33], [cx + 9, by - 33]], SKIN, INK, 1.6)
        // boxing gloves
        ellipse(cx - 14, by - 15 + sw, 6.5, 6, '#e0473f'); rr(cx - 18, by - 12 + sw, 8, 3, 1, '#ffffff', INK, 1.2)
        ellipse(cx + 14, by - 15 - sw, 6.5, 6, '#e0473f'); rr(cx + 10, by - 12 - sw, 8, 3, 1, '#ffffff', INK, 1.2)
        const spikes: Pt[] = [[cx - 13, HY - 2], [cx - 15, HY - 12], [cx - 9, HY - 10], [cx - 8, HY - 19], [cx - 2, HY - 13], [cx + 2, HY - 22],
          [cx + 5, HY - 13], [cx + 11, HY - 18], [cx + 10, HY - 9], [cx + 15, HY - 10], [cx + 13, HY - 2]]
        if (back) {
          ellipse(cx, HY, 12.5, 12, SKIN)
          // the hair covers the whole back of the head
          poly([...spikes, [cx + 12, HY + 6], [cx + 6, HY + 11], [cx, HY + 8], [cx - 6, HY + 11], [cx - 12, HY + 6]], '#5a3424')
          rr(cx - 13, HY - 6, 26, 5, 2, '#f1b42c', INK, 1.6)
          poly([[cx - 1 + bx, HY - 4], [cx - 7 + bx + step * 2, HY + 12], [cx - 2 + bx, HY + 11]], '#f1b42c', INK, 1.4)   // knot tails
          poly([[cx + 1 + bx, HY - 4], [cx + 7 + bx + step * 2, HY + 12], [cx + 2 + bx, HY + 11]], '#f1b42c', INK, 1.4)
        } else {
          ellipse(cx, HY, 12.5, 12, SKIN); face(cx + fx, HY + 1)
          poly(spikes, '#5a3424')
          rr(cx - 13, HY - 6, 26, 5, 2, '#f1b42c', INK, 1.6)
          poly([[cx + 12, HY - 5], [cx + 22, HY - 9 + step], [cx + 20, HY - 3]], '#f1b42c', INK, 1.4)
          poly([[cx + 12, HY - 3], [cx + 21, HY - step], [cx + 17, HY + 3]], '#f1b42c', INK, 1.4)
        }
      }
    }

    // local player marker (only in the static preview; the game draws its own)
    if (marker) {
      const ty = HY - (hero.name === 'Mage' ? 44 : 30)
      poly([[cx - 8, ty - 9], [cx + 8, ty - 9], [cx, ty]], '#ffffff')
    }
  }
}
