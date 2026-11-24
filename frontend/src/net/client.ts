// Browser side of online play.
//  NetClient: the WebSocket connection + room / lobby state (React reads it with useSyncExternalStore)
//  NetMatch:  an online match. It looks exactly like the bots Match (MatchLike) to the screens and the
//             map, but every action is sent to the server, and the state is the server's private view.

import type { Listener, MatchEvent, MatchLike, MatchState, Modal } from '../game/match'
import type { ClientMsg, RoomInfo, ServerMsg } from './protocol'

export interface NetSnapshot {
  status: 'connecting' | 'open' | 'closed'
  room: RoomInfo | null
  error: string | null
  notice: string | null        // e.g. "X left, so the game was stopped."
  match: NetMatch | null
}

export class NetClient {
  private ws: WebSocket | null = null
  private subs = new Set<() => void>()
  private snap: NetSnapshot = { status: 'connecting', room: null, error: null, notice: null, match: null }
  private errTimer = 0

  constructor() { this.connect() }

  subscribe = (fn: () => void) => { this.subs.add(fn); return () => { this.subs.delete(fn) } }
  getSnapshot = () => this.snap
  private set(patch: Partial<NetSnapshot>) { this.snap = { ...this.snap, ...patch }; this.subs.forEach(fn => fn()) }

  private connect() {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws'
    const ws = new WebSocket(`${proto}://${location.host}/ws`)
    this.ws = ws
    this.set({ status: 'connecting' })
    ws.onopen = () => this.set({ status: 'open', error: null })
    ws.onclose = () => { if (this.ws === ws) this.set({ status: 'closed', room: null, match: null }) }
    ws.onmessage = e => this.receive(JSON.parse(e.data) as ServerMsg)
  }

  reconnect() { this.ws?.close(); this.connect() }
  close() { const ws = this.ws; this.ws = null; ws?.close() }

  send(msg: ClientMsg) { if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg)) }

  private receive(msg: ServerMsg) {
    switch (msg.t) {
      case 'room':
        this.set({ room: msg.room, ...(msg.room ? {} : { match: null }) })
        return
      case 'error':
        this.set({ error: msg.text })
        clearTimeout(this.errTimer)
        this.errTimer = window.setTimeout(() => this.set({ error: null }), 3500)
        return
      case 'aborted':
        this.snap.match?.dispose()
        this.set({ match: null, notice: msg.text })
        return
      case 'view': {
        let m = this.snap.match
        // a fresh deal (first game, or the host started another one) gets a fresh match + map
        if (!m || (m.state.phase === 'over' && msg.view.phase !== 'over')) {
          m?.dispose()
          m = new NetMatch(this, msg.view)
          this.set({ match: m, notice: null })
        } else m.receive(msg.view)
        return
      }
      case 'pos': this.snap.match?.receivePos(msg.id, msg.x, msg.y); return
      case 'event': this.snap.match?.receiveEvent(msg.ev, msg.id); return
    }
  }

  // lobby actions
  create(name: string) { this.set({ notice: null }); this.send({ t: 'create', name }) }
  join(code: string, name: string) { this.set({ notice: null }); this.send({ t: 'join', code, name }) }
  leave() { this.snap.match?.dispose(); this.set({ match: null }); this.send({ t: 'leave' }) }
  start() { this.send({ t: 'start' }) }
  /** end screen -> back to the room (the game stays finished on the server) */
  backToRoom() { this.snap.match?.dispose(); this.set({ match: null }) }
}

export class NetMatch implements MatchLike {
  readonly online = true
  state: MatchState
  private view: MatchState
  private subs = new Set<() => void>()
  private listeners = new Map<MatchEvent, Set<Listener>>()
  // things only this browser knows until they are sent
  private local = { ask: null as number | null, choice: undefined as number | null | undefined, revealed: false, reach: null as number | null }

  constructor(private net: NetClient, view: MatchState) {
    this.view = view
    this.state = this.compose()
  }

  // ---------------------------------------------------------------- store
  subscribe = (fn: () => void) => { this.subs.add(fn); return () => { this.subs.delete(fn) } }
  getSnapshot = () => this.state
  on(ev: MatchEvent, fn: Listener) {
    if (!this.listeners.has(ev)) this.listeners.set(ev, new Set())
    this.listeners.get(ev)!.add(fn)
    return () => { this.listeners.get(ev)?.delete(fn) }
  }
  private emit(ev: MatchEvent, ...args: number[]) {
    this.listeners.get(ev)?.forEach(fn => { try { fn(...args) } catch (err) { console.error(`[net] ${ev} listener failed`, err) } })
  }
  private compose(): MatchState {
    const v = this.view, l = this.local
    let modal: Modal | null = v.modal
    if (!modal && l.ask !== null && v.phase === 'play') modal = { kind: 'ask', target: l.ask }
    else if (modal?.kind === 'intro') modal = { ...modal, revealed: l.revealed }
    else if (modal?.kind === 'meeting') modal = { ...modal, choice: l.choice }
    return { ...v, reach: l.reach, modal }
  }
  private commit() { this.state = this.compose(); this.subs.forEach(fn => fn()) }

  // ---------------------------------------------------------------- from the server
  receive(view: MatchState) {
    const prev = this.view
    if (view.modal && this.local.ask !== null) this.local.ask = null              // something else came up
    if (view.modal?.kind !== 'meeting') this.local.choice = undefined
    this.view = view
    this.commit()
    if (JSON.stringify(prev.players[prev.me]?.marks) !== JSON.stringify(view.players[view.me]?.marks) || prev.me !== view.me) this.emit('marks')
  }

  receivePos(id: number, x: number, y: number) {
    const pos = [...this.view.pos]
    pos[id] = { x, y }
    this.view = { ...this.view, pos }
    this.state = { ...this.state, pos }
    this.emit('move', id)
  }

  receiveEvent(ev: 'blackout' | 'glitch' | 'meeting' | 'sync', id?: number) {
    if (ev === 'blackout') { this.local.ask = null; this.local.reach = null; this.commit() }
    this.emit(ev, ...(id === undefined ? [] : [id]))
  }

  // ---------------------------------------------------------------- MatchLike
  get paused() { return this.state.phase !== 'play' || this.state.modal !== null }
  dispose() { this.listeners.clear() }

  setReach(id: number | null) { if (this.local.reach !== id) { this.local.reach = id; this.commit() } }
  // activities aren't on the online server yet: the stations are there, but can't be used online
  setStation() {}
  canActivity() { return false }
  startActivity() {}
  finishActivity() {}
  canCopy(by: number, target: number | null) {
    const p = this.state.players
    return target !== null && by === this.state.me && p[by].isCopycat && p[target].look !== p[by].look
  }
  canChallenge(by: number, target: number | null) { return target !== null && target !== by && !this.state.players[by].challengeUsed }

  revealRole() { this.local.revealed = true; this.commit() }
  begin() { this.net.send({ t: 'ready' }) }
  youCopy() {
    const t = this.local.reach
    if (!this.paused && this.canCopy(this.state.me, t)) this.net.send({ t: 'copy', target: t! })
  }
  askChallenge() {
    const t = this.local.reach
    if (!this.paused && this.canChallenge(this.state.me, t)) { this.local.ask = t; this.commit() }
  }
  challengeSlot(slot: number) {
    if (this.local.ask === null) return
    this.net.send({ t: 'challenge', target: this.local.ask, slot })
    this.local.ask = null
    this.commit()
  }
  answerChallenge(claim: number) { this.net.send({ t: 'answer', claim }) }
  closeModal() {
    if (this.local.ask !== null) { this.local.ask = null; this.commit() }
    else if (this.view.modal?.kind === 'result') this.net.send({ t: 'close' })
  }
  seatsReady() {}
  pickVote(choice: number | null) { this.local.choice = choice; this.commit() }
  castVote() { if (this.local.choice !== undefined) this.net.send({ t: 'vote', choice: this.local.choice }) }
  afterTally() { this.net.send({ t: 'ready' }) }
  restart() { this.net.backToRoom() }
  moved(x: number, y: number) { this.net.send({ t: 'move', x, y }) }
  goalFor() { return undefined }
  botAct() {}
}
