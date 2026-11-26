import { useEffect, useRef } from 'react'
import { generateVillage, MAP_W, MAP_H } from '../game/mapData'
import { createIsoPainter, renderIso } from '../game/iso/renderIso'
import { HEROES } from '../game/characters'

// Static previews (open with ?iso):
//   ?iso         the whole painted village
//   ?iso&full    the same at natural size (for close-up checks)
//   ?iso&heroes  every hero pose and walk frame side by side
//   ?iso&export  renders the landing-page art; window.__export() returns it as data URLs
export default function IsoPreview() {
  const host = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!host.current) return
    const q = new URLSearchParams(window.location.search)
    if (q.has('export')) Object.assign(window, { __export: exportLandingArt })
    const canvas = q.has('heroes') ? heroSheet() : renderIso(generateVillage()).canvas
    if (!q.has('full') && !q.has('heroes')) {
      canvas.style.width = '100%'
      canvas.style.height = 'auto'
    }
    canvas.style.imageRendering = 'auto'
    host.current.replaceChildren(canvas)
  }, [])

  return <div ref={host} className="min-h-full w-full bg-night" />
}

// rows = heroes; 16 columns = every facing (S, SSW, SW, ... N, ... SSE), standing; ?heroes&walk = mid-step
const DIRS: [number, boolean][] = Array.from({ length: 16 }, (_, d) => (d <= 8 ? [d, false] : [16 - d, true]))
function heroSheet() {
  const p = createIsoPainter(generateVillage())
  const CW = 90, RH = 170
  const c = document.createElement('canvas')
  c.width = CW * 16; c.height = RH * HEROES.length
  const g = c.getContext('2d')!
  g.fillStyle = '#7da23c'; g.fillRect(0, 0, c.width, c.height)
  HEROES.forEach((_, i) => {
    let col = 0
    const step = new URLSearchParams(window.location.search).has('walk') ? 1 : 0
    for (const [view, flip] of DIRS) {
      const spr = p.heroSprite(i, false, view, step)
      const x = col * CW + CW / 2, y = i * RH + RH - 30
      g.save(); g.translate(x, y); if (flip) g.scale(-1, 1)
      g.drawImage(spr.canvas, -spr.ax, -spr.ay); g.restore()
      col++
    }
  })
  return c
}

// Landing-page art, cut from the real village around the well plaza (no heroes in it):
//   village.webp: the largest 2.4:1 rectangle that fits inside the diamond-shaped world, so no
//                 empty corners; the page scales it to cover the screen (phones see the middle)
//   hero-0..3.png: each hero standing, 3x size, trimmed to the drawing
//   prop-*.png: the stations, the well and the chest, 2x size, trimmed
function exportLandingArt() {
  const map = generateVillage()
  const world = renderIso(map, 7, false).canvas
  const p = createIsoPainter(map)
  const [cx, cy] = p.C(36, 22)
  // the world is a slanted diamond, so search for the largest 2.4:1 crop near the plaza whose
  // corners (and edge midpoints) all land on real tiles, keeping a 2-tile margin
  const ratio = 2.4
  const inside = (px: number, py: number) => { const t = p.toTile(px, py); return t.x >= 2 && t.y >= 2 && t.x < MAP_W - 2 && t.y < MAP_H - 2 }
  const fits = (x: number, y: number, w: number, h: number) =>
    [[0, 0], [0.5, 0], [1, 0], [0, 0.5], [1, 0.5], [0, 1], [0.5, 1], [1, 1]].every(([fx, fy]) => inside(x + fx * w, y + fy * h))
  let w = 0, h = 0, x = 0, y = 0
  for (let hh = 1100; hh >= 300 && !w; hh -= 10) {
    const ww = Math.round(hh * ratio)
    for (let dx = -600; dx <= 600 && !w; dx += 40) for (let dy = -300; dy <= 300 && !w; dy += 40) {
      const xx = cx + dx - ww / 2, yy = cy + dy - hh / 2
      if (fits(xx, yy, ww, hh)) { w = ww; h = hh; x = xx; y = yy }
    }
  }
  const bg = document.createElement('canvas')
  bg.width = w; bg.height = h
  bg.getContext('2d')!.drawImage(world, x, y, w, h, 0, 0, w, h)
  const trim = (c: HTMLCanvasElement) => {
    const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data
    let x0 = c.width, y0 = c.height, x1 = 0, y1 = 0
    for (let y = 0; y < c.height; y++) for (let x = 0; x < c.width; x++) if (d[(y * c.width + x) * 4 + 3] > 8) {
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y)
    }
    const out = document.createElement('canvas')
    out.width = x1 - x0 + 9; out.height = y1 - y0 + 9
    out.getContext('2d')!.drawImage(c, 4 - x0, 4 - y0)
    return out
  }
  return {
    'village.webp': bg.toDataURL('image/webp', 0.78),
    ...Object.fromEntries(HEROES.map((_, i) => [`hero-${i}.png`, trim(p.heroHiRes(i, 1, 3)).toDataURL('image/png')])),
    ...Object.fromEntries((['archery', 'cauldron', 'bell', 'well', 'chest'] as const).map(k => [`prop-${k}.png`, trim(p.propHiRes(k, 2)).toDataURL('image/png')])),
  }
}
