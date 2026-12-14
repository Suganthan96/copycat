// The browser's connection to the movement relay. Reconnects by itself and re-introduces itself.
import type { Player } from '../chain/player'
import { relayMessage, type ClientMsg, type ServerMsg } from './protocol'

/** VITE_RELAY_URL (e.g. wss://copycat-relay.onrender.com/ws) when the site is hosted without the relay (Vercel);
 *  otherwise the relay is on this same host (npm run dev, npm start, a tunnel) */
export function relayUrl() {
  const set = ((import.meta as { env?: Record<string, string | undefined> }).env?.VITE_RELAY_URL)?.trim()
  return set || `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`
}

export class Relay {
  names: Record<string, string> = {}
  connected = false
  onNames: () => void = () => {}
  onPos: (epoch: number, id: number, x: number, y: number) => void = () => {}
  onRefused: (epoch: number) => void = () => {}
  onStatus: () => void = () => {}
  /** the same game wallet connected from another tab; this one no longer moves */
  onReplaced: () => void = () => {}
  replaced = false
  private ws: WebSocket | null = null
  private closed = false
  private retry = 0
  private last: { epoch: number; avatar: number; x: number; y: number } | null = null

  constructor(private player: Player, private room: string, private name: string, private url = relayUrl()) { this.open() }

  private open() {
    const ws = new WebSocket(this.url)
    this.ws = ws
    ws.onopen = async () => {
      const at = Date.now()
      const sig = await this.player.sign(relayMessage(this.room, at))
      if (this.ws !== ws) return
      this.retry = 0
      this.send({ t: 'hello', room: this.room, address: this.player.address, name: this.name, at, sig })
      if (this.last) this.send({ t: 'claim', ...this.last })
      this.connected = true
      this.onStatus()
    }
    ws.onmessage = e => {
      const m = JSON.parse(String(e.data)) as ServerMsg
      if (m.t === 'names') { this.names = m.names; this.onNames() }
      else if (m.t === 'pos') this.onPos(m.epoch, m.id, m.x, m.y)
      else if (m.t === 'refused') this.onRefused(m.epoch)
      else if (m.t === 'replaced') { this.closed = true; this.replaced = true; this.onReplaced() }   // don't fight the other tab for the connection
      else if (m.t === 'error') console.warn('[relay]', m.text)
    }
    ws.onclose = () => {
      if (this.ws !== ws) return
      this.connected = false
      this.onStatus()
      if (!this.closed) setTimeout(() => { if (!this.closed && this.ws === ws) this.open() }, Math.min(1000 * 2 ** this.retry++, 8000))
    }
  }
  private send(m: ClientMsg) { if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(m)) }

  claim(epoch: number, avatar: number, x: number, y: number) {
    this.last = { epoch, avatar, x, y }
    this.send({ t: 'claim', ...this.last })
  }
  move(epoch: number, x: number, y: number) {
    if (this.last?.epoch === epoch) { this.last.x = x; this.last.y = y }
    this.send({ t: 'move', epoch, x, y })
  }
  close() { this.closed = true; const ws = this.ws; this.ws = null; ws?.close() }
}
