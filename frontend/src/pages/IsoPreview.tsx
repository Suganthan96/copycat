import { useEffect, useRef } from 'react'
import { generateVillage } from '../game/mapData'
import { createIsoPainter, renderIso } from '../game/iso/renderIso'
import { HEROES } from '../game/characters'

// Static previews (open with ?iso):
//   ?iso         the whole painted village
//   ?iso&full    the same at natural size (for close-up checks)
//   ?iso&heroes  every hero pose and walk frame side by side
export default function IsoPreview() {
  const host = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!host.current) return
    const q = new URLSearchParams(window.location.search)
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
