// Copycat game server: rooms with a 4-letter code, then one Game per room.
//   npm run server            (port 8787; the Vite dev server forwards /ws to it)
//   PORT=8787 ROUND_SECONDS=10 npm run server     (short rounds for testing)
// In production it also serves the built site from dist/, so one process hosts everything.

import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { extname, join, normalize } from 'node:path'
import { fileURLToPath } from 'node:url'
import { WebSocketServer, WebSocket } from 'ws'
import { Game } from './game'
import { MAX_PLAYERS, type ClientMsg, type ServerMsg, type RoomInfo } from '../src/net/protocol'

const PORT = Number(process.env.PORT ?? 8787)
const ROUND_SECONDS = process.env.ROUND_SECONDS ? Number(process.env.ROUND_SECONDS) : undefined
const DIST = fileURLToPath(new URL('../dist/', import.meta.url))

interface Member { ws: WebSocket; name: string }
interface Room { code: string; members: Member[]; game: Game | null }

const rooms = new Map<string, Room>()
const roomOf = new Map<WebSocket, Room>()

const send = (ws: WebSocket, msg: ServerMsg) => { if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg)) }

function newCode() {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ'   // no I / O, they look like 1 / 0
  let code = ''
  do { code = Array.from({ length: 4 }, () => A[Math.floor(Math.random() * A.length)]).join('') } while (rooms.has(code))
  return code
}

function sendRoom(room: Room) {
  room.members.forEach((m, i) => {
    const info: RoomInfo = { code: room.code, names: room.members.map(x => x.name), you: i, host: 0, inGame: !!room.game }
    send(m.ws, { t: 'room', room: info })
  })
}

function cleanName(name: unknown) {
  const s = String(name ?? '').replace(/[^\p{L}\p{N} _.-]/gu, '').trim().slice(0, 14)
  return s || 'Villager'
}

function leave(ws: WebSocket) {
  const room = roomOf.get(ws)
  if (!room) return
  roomOf.delete(ws)
  const who = room.members.find(m => m.ws === ws)
  room.members = room.members.filter(m => m.ws !== ws)
  if (room.game) {
    // a player leaving mid-game ends it for everyone (the design's "forfeit"); back to the room
    const live = room.game.phase !== 'over'
    room.game.stop()
    room.game = null
    if (live) room.members.forEach(m => send(m.ws, { t: 'aborted', text: `${who?.name ?? 'A player'} left, so the game was stopped.` }))
  }
  if (room.members.length === 0) rooms.delete(room.code)
  else sendRoom(room)
  send(ws, { t: 'room', room: null })
}

function startGame(room: Room) {
  room.game?.stop()
  const members = [...room.members]
  room.game = new Game(
    (seat, msg) => { const m = members[seat]; if (m) send(m.ws, msg) },
    room.code,
    members.map(m => m.name),
    ROUND_SECONDS,
  )
  sendRoom(room)
}

function handle(ws: WebSocket, msg: ClientMsg) {
  const room = roomOf.get(ws)
  const seat = room ? room.members.findIndex(m => m.ws === ws) : -1
  switch (msg.t) {
    case 'create': {
      if (room) leave(ws)
      const r: Room = { code: newCode(), members: [{ ws, name: cleanName(msg.name) }], game: null }
      rooms.set(r.code, r); roomOf.set(ws, r)
      return sendRoom(r)
    }
    case 'join': {
      const r = rooms.get(String(msg.code ?? '').toUpperCase().trim())
      if (!r) return send(ws, { t: 'error', text: 'No room with that code.' })
      if (r === room) return sendRoom(r)
      if (r.game) return send(ws, { t: 'error', text: 'That game has already started.' })
      if (r.members.length >= MAX_PLAYERS) return send(ws, { t: 'error', text: 'That room is full.' })
      if (room) leave(ws)
      r.members.push({ ws, name: cleanName(msg.name) }); roomOf.set(ws, r)
      return sendRoom(r)
    }
    case 'leave': return leave(ws)
    case 'start': {
      if (!room || seat !== 0) return
      if (room.members.length !== MAX_PLAYERS) return send(ws, { t: 'error', text: `Copycat needs exactly ${MAX_PLAYERS} players.` })
      if (room.game && room.game.phase !== 'over') return
      return startGame(room)
    }
  }
  const g = room?.game
  if (!g || seat < 0) return
  switch (msg.t) {
    case 'ready': return g.ready(seat)
    case 'move': return g.move(seat, Number(msg.x), Number(msg.y))
    case 'copy': return g.copy(seat, Number(msg.target))
    case 'challenge': return g.challenge(seat, Number(msg.target), Number(msg.slot))
    case 'answer': return g.answer(seat, Number(msg.claim))
    case 'close': return g.close(seat)
    case 'vote': return g.vote(seat, msg.choice === null ? null : Number(msg.choice))
  }
}

// ---------------------------------------------------------------- http (built site) + websocket
const TYPES: Record<string, string> = {
  '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml',
  '.ogg': 'audio/ogg', '.json': 'application/json', '.woff2': 'font/woff2', '.ico': 'image/x-icon',
}
const http = createServer(async (req, res) => {
  const path = normalize(decodeURIComponent((req.url ?? '/').split('?')[0])).replace(/^(\.\.[/\\])+/, '')
  for (const file of [join(DIST, path), join(DIST, 'index.html')]) {
    if (!file.startsWith(DIST)) break
    try {
      const body = await readFile(file)
      res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' })
      return res.end(body)
    } catch { /* try the next one */ }
  }
  res.writeHead(404).end('Not built yet: run `npm run build`, or use `npm run dev`.')
})

const wss = new WebSocketServer({ server: http, path: '/ws' })
wss.on('connection', ws => {
  ws.on('message', data => {
    let msg: ClientMsg
    try { msg = JSON.parse(String(data)) } catch { return }
    try { handle(ws, msg) } catch (err) { console.error('[copycat] bad message', msg, err) }
  })
  ws.on('close', () => leave(ws))
})

http.listen(PORT, () => console.log(`[copycat] game server on http://localhost:${PORT} (ws: /ws)`))
