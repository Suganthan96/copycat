// Generates the Copycat logo SVGs on a pixel grid (crisp at any size, no font needed).
// Usage: node scripts/logo.mjs public/brand   (then move public/brand/favicon.svg to public/)
import { writeFileSync, mkdirSync } from 'node:fs'
const OUT = process.argv[2]
mkdirSync(OUT, { recursive: true })

const C = { night: '#14102a', cream: '#f3e9d2', creamShade: '#d9c9a3', purple: '#c084fc', purpleShade: '#9d5ce0', amber: '#f59e0b', cyan: '#22d3ee' }

// ---- the mark: a cat face, left half true (cream), right half the copy (purple), with a glitch slice
const HEAD = [
  '................',
  '..X..........X..',
  '..XX........XX..',
  '..XXX......XXX..',
  '..XXXXXXXXXXXX..',
  '.XXXXXXXXXXXXXX.',
  '.XXXXXXXXXXXXXX.',
  '.XXXXXXXXXXXXXX.',
  '.XXXXXXXXXXXXXX.',
  '.XXXXXXXXXXXXXX.',
  '.XXXXXXXXXXXXXX.',
  '..XXXXXXXXXXXX..',
  '...XXXXXXXXXX...',
  '.....XXXXXX.....',
  '................',
  '................',
]
function markCells() {
  const cells = new Map() // "x,y" -> colour
  HEAD.forEach((row, y) => [...row].forEach((ch, x) => {
    if (ch !== 'X') return
    const right = x >= 8
    // bottom row of each half a shade darker, for a little depth
    const shade = y >= 11 || (y === 10 && (x === 1 || x === 14))
    cells.set(`${x},${y}`, right ? (shade ? C.purpleShade : C.purple) : (shade ? C.creamShade : C.cream))
  }))
  // inner ears
  for (const [x, y] of [[3, 3], [12, 3]]) cells.set(`${x},${y}`, x < 8 ? C.amber : C.amber)
  // eyes: amber with a slit pupil
  for (const [x0] of [[3], [10]]) for (const y of [7, 8]) {
    cells.set(`${x0},${y}`, C.amber); cells.set(`${x0 + 1},${y}`, C.night); cells.set(`${x0 + 2},${y}`, C.amber)
  }
  // nose + mouth
  cells.set('7,10', C.night); cells.set('8,10', C.night)
  cells.set('6,11', C.night); cells.set('9,11', C.night)
  // glitch: rows 6 and 9 of the copied half slip one pixel right, a cyan fringe shows on the seam
  for (const y of [6, 9]) {
    const row = []
    for (let x = 8; x <= 15; x++) row.push([x, cells.get(`${x},${y}`)])
    for (const [x] of row) cells.delete(`${x},${y}`)
    for (const [x, col] of row) if (col) cells.set(`${x + 1},${y}`, col)
    cells.set(`8,${y}`, C.cyan)
  }
  return cells
}

// outline: every empty cell touching the shape gets the night colour (so it reads on light backgrounds too)
function outlined(cells) {
  const out = new Map()
  for (const k of cells.keys()) {
    const [x, y] = k.split(',').map(Number)
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const n = `${x + dx},${y + dy}`
      if (!cells.has(n)) out.set(n, C.night)
    }
  }
  for (const [k, v] of cells) out.set(k, v)
  return out
}

// ---- wordmark: a chunky 6x7 pixel font; a purple copy of the word sits one pixel behind it
const FONT = {
  C: ['.XXXX.', 'XX..XX', 'XX....', 'XX....', 'XX....', 'XX..XX', '.XXXX.'],
  O: ['.XXXX.', 'XX..XX', 'XX..XX', 'XX..XX', 'XX..XX', 'XX..XX', '.XXXX.'],
  P: ['XXXXX.', 'XX..XX', 'XX..XX', 'XXXXX.', 'XX....', 'XX....', 'XX....'],
  Y: ['XX..XX', 'XX..XX', 'XX..XX', '.XXXX.', '..XX..', '..XX..', '..XX..'],
  A: ['.XXXX.', 'XX..XX', 'XX..XX', 'XXXXXX', 'XX..XX', 'XX..XX', 'XX..XX'],
  T: ['XXXXXX', '..XX..', '..XX..', '..XX..', '..XX..', '..XX..', '..XX..'],
}
function wordCells(ox, oy) {
  const front = new Map(), back = new Map()
  let x = ox
  ;[...'COPYCAT'].forEach((ch, i) => {
    const col = i < 4 ? C.cream : C.amber
    FONT[ch].forEach((row, y) => [...row].forEach((c, dx) => {
      if (c !== 'X') return
      front.set(`${x + dx},${oy + y}`, col)
      back.set(`${x + dx + 1},${oy + y + 1}`, C.purple)
    }))
    x += 7
  })
  const cells = new Map(back)
  for (const [k, v] of front) cells.set(k, v)
  return { cells, width: x - ox }
}

// merge same-colour horizontal runs into rects to keep the SVG small
function rects(cells) {
  const byRow = new Map()
  for (const [k, col] of cells) {
    const [x, y] = k.split(',').map(Number)
    if (!byRow.has(y)) byRow.set(y, [])
    byRow.get(y).push([x, col])
  }
  let s = ''
  for (const [y, row] of byRow) {
    row.sort((a, b) => a[0] - b[0])
    for (let i = 0; i < row.length;) {
      let j = i
      while (j + 1 < row.length && row[j + 1][0] === row[j][0] + 1 && row[j + 1][1] === row[i][1]) j++
      s += `<rect x="${row[i][0]}" y="${y}" width="${j - i + 1}" height="1" fill="${row[i][1]}"/>`
      i = j + 1
    }
  }
  return s
}

const svg = (w, h, body, extra = '', x0 = 0) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x0} 0 ${w} ${h}" width="${w * 8}" height="${h * 8}" shape-rendering="crispEdges">${extra}${body}</svg>\n`
const credit = '<title>Copycat</title>'

// the mark alone, with outline (transparent background). Shape spans x 0..16, y 0..14 after outline.
const mark = outlined(markCells())
writeFileSync(`${OUT}/logo-mark.svg`, svg(17, 15, rects(mark), credit))

// favicon: the mark on a night tile
writeFileSync(`${OUT}/favicon.svg`, svg(17, 17,
  `<g transform="translate(0 1)">${rects(markCells())}</g>`,
  `${credit}<rect width="17" height="17" rx="3" fill="${C.night}"/>`))

// horizontal lockup: mark + wordmark, vertically centred
const word = wordCells(20, 4)
const all = new Map(mark)
for (const [k, v] of word.cells) all.set(k, v)
writeFileSync(`${OUT}/logo.svg`, svg(20 + word.width + 1, 15, rects(all), credit))

// wordmark alone
const w2 = wordCells(0, 0)
// letters span 0..48 and the purple copy 1..49: start the box at -0.5 so the whole word (letters + copy)
// sits dead centre, with the same margin on both sides
writeFileSync(`${OUT}/logo-word.svg`, svg(w2.width + 1, 8, rects(w2.cells), credit, -0.5))
console.log('ok')
