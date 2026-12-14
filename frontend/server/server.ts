// Copycat movement relay. The game is onchain (contracts/CopycatGame.sol); this only passes footsteps
// between the four seated players of a room, so walking around doesn't cost a transaction per step.
//   npm run server            (port 8787; the Vite dev server forwards /ws to it)
//   GAME_ADDRESS=0x... RPC_URL=https://... npm run server      (another deployment)
// A socket gets in by signing with a wallet that holds a seat in that onchain room. It then says which
// avatar it moves. The relay knows which socket moves which avatar, and nothing about roles, faces or traits.
// In production it also serves the built site from dist/, so one process hosts everything.

import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { extname, join, normalize } from 'node:path'
import { fileURLToPath } from 'node:url'
import { WebSocketServer, WebSocket } from 'ws'
import { createPublicClient, http as httpTransport, verifyMessage, type Address, type Hex } from 'viem'
import { sepolia } from 'viem/chains'
import { gameAbi } from '../src/chain/abi'
import { GAME_ADDRESS, RPC_URL } from '../src/chain/config'
import { generateVillage, MAP_H, MAP_W } from '../src/game/mapData'
import { MAX_PLAYERS, relayMessage, type ClientMsg, type ServerMsg } from '../src/net/protocol'

const PORT = Number(process.env.PORT ?? 8787)
const DIST = fileURLToPath(new URL('../dist/', import.meta.url))
const MOVE_GAP_MS = 80            // fastest average step rate...
const MOVE_BURST = 4              // ...but steps that arrive bunched up (a busy machine, a slow network) still count
const client = createPublicClient({ chain: sepolia, transport: httpTransport(process.env.RPC_URL ?? RPC_URL, { retryCount: 4 }) })
const contract = { address: (process.env.GAME_ADDRESS ?? GAME_ADDRESS) as Address, abi: gameAbi } as const
const map = generateVillage()     // same seed as the browser, so walls match exactly

interface Spot { owner: Member; x: number; y: number }
interface Member { ws: WebSocket; room: Room; address: string; name: string; lastMove: number; credit: number }
interface Room {
  id: string
  members: Map<string, Member>              // by address
  names: Map<string, string>
  epochs: Map<number, Map<number, Spot>>    // epoch -> avatar -> where it stands
}
const rooms = new Map<string, Room>()
const memberOf = new Map<WebSocket, Member>()

const send = (ws: WebSocket, msg: ServerMsg) => { if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg)) }
const sendNames = (room: Room) => {
  const names = Object.fromEntries(room.names)
  room.members.forEach(m => send(m.ws, { t: 'names', names }))
}
const cleanName = (name: unknown) => String(name ?? '').replace(/[^\p{L}\p{N} _.-]/gu, '').trim().slice(0, 14) || 'Villager'
const walkable = (x: number, y: number) => Number.isInteger(x) && Number.isInteger(y) && x >= 0 && y >= 0 && x < MAP_W && y < MAP_H && !map.solid[y][x]

async function seated(id: string, address: string) {
  // a join may be a block old: look a few times before saying no
  for (let i = 0; i < 4; i++) {
    const room = await client.readContract({ ...contract, functionName: 'getRoom', args: [BigInt(id)] })
    if (room.players.some(p => p.toLowerCase() === address)) return true
    await new Promise(r => setTimeout(r, 3000))
  }
  return false
}

async function hello(ws: WebSocket, msg: Extract<ClientMsg, { t: 'hello' }>) {
  const address = String(msg.address).toLowerCase()
  if (!/^\d{1,20}$/.test(msg.room) || !/^0x[0-9a-f]{40}$/.test(address) || Math.abs(Date.now() - msg.at) > 5 * 60_000) return send(ws, { t: 'error', text: 'Bad hello.' })
  const ok = await verifyMessage({ address: address as Address, message: relayMessage(msg.room, msg.at), signature: msg.sig as Hex })
  if (!ok || !(await seated(msg.room, address))) return send(ws, { t: 'error', text: 'That wallet has no seat in this room.' })
  if (ws.readyState !== WebSocket.OPEN) return
  const room: Room = rooms.get(msg.room) ?? { id: msg.room, members: new Map(), names: new Map(), epochs: new Map() }
  rooms.set(msg.room, room)
  const old = room.members.get(address)              // a reload: the new tab takes over, and keeps its avatars
  const me: Member = { ws, room, address, name: cleanName(msg.name), lastMove: 0, credit: MOVE_BURST }
  if (old) {
    memberOf.delete(old.ws)
    room.epochs.forEach(e => e.forEach((s: Spot) => { if (s.owner.address === address) s.owner = me }))
    send(old.ws, { t: 'replaced' })
    old.ws.close()
  }
  room.members.set(address, me)
  room.names.set(address, me.name)
  memberOf.set(ws, me)
  sendNames(room)
}

function claim(me: Member, msg: Extract<ClientMsg, { t: 'claim' }>) {
  const { epoch, avatar, x, y } = msg
  if (!Number.isInteger(epoch) || epoch < 0 || epoch > 20 || !(avatar >= 0 && avatar < MAX_PLAYERS) || !walkable(x, y)) return
  const spots = me.room.epochs.get(epoch) ?? new Map<number, Spot>()
  me.room.epochs.set(epoch, spots)
  const there = spots.get(avatar)
  const other = [...spots].some(([a, s]) => a !== avatar && s.owner.address === me.address)
  if ((there && there.owner.address !== me.address) || other) return send(me.ws, { t: 'refused', epoch })
  const moved = !there || there.x !== x || there.y !== y      // new, or put somewhere else (a reconnect, a seat at the meeting)
  if (there) { there.owner = me; there.x = x; there.y = y } else spots.set(avatar, { owner: me, x, y })
  for (const [id, s] of spots) send(me.ws, { t: 'pos', epoch, id, x: s.x, y: s.y })
  if (moved) me.room.members.forEach(m => { if (m !== me) send(m.ws, { t: 'pos', epoch, id: avatar, x, y }) })
}

function move(me: Member, msg: Extract<ClientMsg, { t: 'move' }>) {
  const spots = me.room.epochs.get(msg.epoch)
  const mine = spots && [...spots].find(([, s]) => s.owner === me)
  if (!spots || !mine) return
  const [id, s] = mine, now = Date.now()
  // a step budget instead of a fixed gap: one step per 80 ms on average, with a few saved up
  me.credit = Math.min(MOVE_BURST, me.credit + (now - me.lastMove) / MOVE_GAP_MS)
  me.lastMove = now
  const ok = walkable(msg.x, msg.y) && Math.abs(msg.x - s.x) <= 1 && Math.abs(msg.y - s.y) <= 1 && me.credit >= 1
  if (!ok) return send(me.ws, { t: 'pos', epoch: msg.epoch, id, x: s.x, y: s.y })       // put them back
  me.credit -= 1
  s.x = msg.x; s.y = msg.y
  me.room.members.forEach(m => { if (m !== me) send(m.ws, { t: 'pos', epoch: msg.epoch, id, x: s.x, y: s.y }) })
}

function gone(ws: WebSocket) {
  const me = memberOf.get(ws)
  if (!me) return
  memberOf.delete(ws)
  if (me.room.members.get(me.address) === me) me.room.members.delete(me.address)
  // keep an empty room a while: everyone may just be reloading
  if (me.room.members.size === 0) setTimeout(() => { if (me.room.members.size === 0 && rooms.get(me.room.id) === me.room) rooms.delete(me.room.id) }, 30 * 60_000)
}

function handle(ws: WebSocket, msg: ClientMsg) {
  if (msg.t === 'hello') return hello(ws, msg)
  const me = memberOf.get(ws)
  if (!me) return
  if (msg.t === 'claim') claim(me, msg)
  else if (msg.t === 'move') move(me, msg)
}

// ---------------------------------------------------------------- http (built site) + websocket
const TYPES: Record<string, string> = {
  '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml',
  '.ogg': 'audio/ogg', '.json': 'application/json', '.woff2': 'font/woff2', '.wasm': 'application/wasm', '.webp': 'image/webp', '.mp3': 'audio/mpeg', '.ico': 'image/x-icon',
}
const http = createServer(async (req, res) => {
  const path = normalize(decodeURIComponent((req.url ?? '/').split('?')[0])).replace(/^(\.\.[/\\])+/, '')
  for (const file of [join(DIST, path), join(DIST, 'index.html')]) {
    if (!file.startsWith(DIST)) break
    try {
      const body = await readFile(file)
      res.writeHead(200, {
        'content-type': TYPES[extname(file)] ?? 'application/octet-stream',
        // lets Zama's encryption use several threads
        'cross-origin-opener-policy': 'same-origin', 'cross-origin-embedder-policy': 'credentialless',
      })
      return res.end(body)
    } catch { /* try the next one */ }
  }
  res.writeHead(404).end('Not built yet: run `npm run build`, or use `npm run dev`.')
})

const wss = new WebSocketServer({ server: http, path: '/ws' })
wss.on('connection', ws => {
  let chain: Promise<unknown> = Promise.resolve()
  ws.on('message', data => {
    let msg: ClientMsg
    try { msg = JSON.parse(String(data)) } catch { return }
    // messages that arrive while a hello is still being checked wait for it
    chain = chain.then(() => handle(ws, msg)).catch(err => console.error('[copycat] bad message', msg?.t, err?.shortMessage ?? err))
  })
  ws.on('close', () => gone(ws))
})

http.listen(PORT, () => console.log(`[copycat] movement relay on http://localhost:${PORT} (ws: /ws)`))
