// The online page's state: wallet -> game wallet -> room -> match.
import { browserPlayer } from './webPlayer'
import type { Address } from 'viem'
import { Relay } from '../net/relay'
import { ChainMatch } from './ChainMatch'
import { CHIP, ROUND_SECONDS, roomCode, roomIdOf } from './config'
import { Phase, Player, errText, getRoom, sleep, type RoomView } from './player'
import { connectWallet, getWallet, subscribeWallet, toSepolia } from './mainWallet'
import { LOW_BALANCE, fundGameWallet, makeGameKey, nameKey, savedGameKey, slotParam } from './wallet'

export interface LobbySnap {
  main: Address | null
  game: Address | null
  balance: bigint | null
  ready: 'idle' | 'loading' | 'ready' | 'failed'     // Zama's public key + encryption worker
  busy: string | null
  error: string | null
  notice: string | null
  id: bigint | null
  code: string | null
  room: RoomView | null
  seat: number
  names: Record<string, string>
  match: ChainMatch | null
}

const LAST = () => `copycat.lastroom.${slotParam()}`

export class Lobby {
  private subs = new Set<() => void>()
  private snap: LobbySnap = { main: null, game: null, balance: null, ready: 'idle', busy: null, error: null, notice: null, id: null, code: null, room: null, seat: -1, names: {}, match: null }
  private player: Player | null = null
  private relay: Relay | null = null
  private closed = false
  private unsub: () => void = () => {}
  private name = (() => { try { return localStorage.getItem(nameKey()) || 'Villager' } catch { return 'Villager' } })()

  constructor() {
    void this.loop()
    // already allowed and set up before: carry on without asking
    this.unsub = subscribeWallet(() => this.followWallet())
    this.followWallet()
  }
  subscribe = (fn: () => void) => { this.subs.add(fn); return () => { this.subs.delete(fn) } }
  getSnapshot = () => this.snap
  private set(p: Partial<LobbySnap>) { this.snap = { ...this.snap, ...p }; this.subs.forEach(fn => fn()) }
  close() { this.closed = true; this.unsub(); this.snap.match?.stop(); this.relay?.close() }

  private async run(busy: string, fn: () => Promise<void>) {
    if (this.snap.busy) return
    this.set({ busy, error: null, notice: null })
    try { await fn() } catch (e) { console.error('[lobby]', e); this.set({ error: errText(e) }) }
    this.set({ busy: null })
  }
  clearError() { this.set({ error: null }) }

  // ---------------------------------------------------------------- wallets
  /** the header button connected, disconnected or switched account */
  private followWallet() {
    const main = getWallet().account
    if (main === this.snap.main || this.snap.match) return         // a running game goes on with its game wallet
    if (this.snap.id !== null) this.leaveScreen()
    this.player = null
    this.set({ main, game: null, balance: null, ready: 'idle' })
    const saved = main && savedGameKey(main)
    if (saved) this.usePlayer(saved)
  }
  connect() {
    return this.run('Check your wallet...', async () => {
      const main = getWallet().account ?? await connectWallet()
      this.followWallet()
      if (this.snap.game) return
      await toSepolia()
      this.set({ busy: 'Sign the message in your wallet (free)...' })
      const key = await makeGameKey(main)
      if (getWallet().account === main) this.usePlayer(key)
    })
  }
  private usePlayer(key: `0x${string}`) {
    this.player = browserPlayer(key)
    this.set({ game: this.player.address, ready: 'loading' })
    void this.refreshBalance()
    this.prepare()
    void this.resume()
  }
  prepare() {
    this.set({ ready: 'loading' })
    const p = this.player
    p?.prepare().then(() => { if (this.player === p) this.set({ ready: 'ready' }) }, e => { console.error('[zama] prepare', e); if (this.player === p) this.set({ ready: 'failed' }) })
  }
  private async refreshBalance() {
    const p = this.player
    try { if (p) { const balance = await p.balance(); if (this.player === p) this.set({ balance }) } } catch { /* next poll */ }
  }
  fund() {
    return this.run('Confirm the top-up in your wallet...', async () => {
      const before = await this.player!.balance()
      await fundGameWallet(this.snap.main!, this.player!.address)
      this.set({ busy: 'Waiting for the top-up to arrive (about 15 s)...' })
      for (let i = 0; i < 60; i++) { await sleep(2500); await this.refreshBalance(); if ((this.snap.balance ?? 0n) > before) return }
      throw new Error("The top-up hasn't arrived yet. It may still be on its way.")
    })
  }
  withdraw() { return this.run('Sending it back to your wallet...', async () => { await this.player!.withdraw(this.snap.main!); await this.refreshBalance() }) }
  get low() { return this.snap.balance !== null && this.snap.balance < LOW_BALANCE }

  // ---------------------------------------------------------------- rooms
  private async resume() {
    let code = new URLSearchParams(location.search).get('room')?.toUpperCase() ?? null
    try { code ??= localStorage.getItem(LAST()) } catch { /* private mode */ }
    const id = code ? roomIdOf(code) : null
    if (id === null) return
    const p = this.player
    try {
      const room = await getRoom(id)
      if (this.player !== p) return
      const seat = this.seatIn(room)
      // a game whose round ended minutes ago with nobody moving it on is stalled: don't walk back into it
      const stalled = room.phase !== Phase.Lobby && Number(room.deadline) > 0 && Date.now() / 1000 > Number(room.deadline) + 300
      if (stalled) {
        try { localStorage.removeItem(LAST()) } catch { /* private mode */ }
        window.history.replaceState(window.history.state, '', location.search.replace(/&room=[^&]*/i, ''))
        this.set({ notice: `Room ${roomCode(id)} has stalled (nobody has played for a while), so you weren't put back in it.` })
        return
      }
      if (seat >= 0 && room.phase !== Phase.Done && room.phase !== Phase.None) this.enterRoom(id, room)
    } catch { /* no such room */ }
  }
  private seatIn(room: RoomView) { return room.players.slice(0, room.seats).findIndex(p => p.toLowerCase() === this.player?.address.toLowerCase()) }

  private enterRoom(id: bigint, room: RoomView) {
    this.relay?.close()
    this.relay = new Relay(this.player!, String(id), this.name)
    this.relay.onNames = () => this.set({ names: { ...this.relay!.names } })
    try { localStorage.setItem(LAST(), roomCode(id)) } catch { /* private mode */ }
    this.set({ id, code: roomCode(id), room, seat: this.seatIn(room), names: {} })
  }
  setName(n: string) { this.name = n }

  create(stakeChips: number) {
    return this.run('Creating the room on Sepolia...', async () => {
      const stake = BigInt(stakeChips) * CHIP
      await this.chips(stake)
      this.set({ busy: 'Creating the room on Sepolia...' })
      const id = await this.player!.createRoom(stake, ROUND_SECONDS)
      this.enterRoom(id, await this.fresh(id, r => this.seatIn(r) >= 0))
    })
  }
  join(code: string) {
    return this.run('Looking for that room...', async () => {
      const id = roomIdOf(code)
      const room = id === null ? null : await getRoom(id)
      if (!room || room.phase === Phase.None) throw new Error('No room with that ID.')
      if (this.seatIn(room) >= 0 && room.phase !== Phase.Done) return this.enterRoom(id!, room)
      if (room.phase !== Phase.Lobby) throw new Error('That game has already started.')
      if (room.seats >= 4) throw new Error('That room is full.')
      await this.chips(room.stake)
      this.set({ busy: 'Taking your seat on Sepolia...' })
      await this.player!.join(id!)
      this.enterRoom(id!, await this.fresh(id!, r => this.seatIn(r) >= 0))
    })
  }
  private async chips(stake: bigint) {
    if (stake === 0n) return
    this.set({ busy: 'Getting your free test chips and approving the stake...' })
    await this.player!.getChips(stake)
  }
  /** the RPC may answer from a block behind */
  private async fresh(id: bigint, ok: (r: RoomView) => boolean) {
    let room = await getRoom(id)
    for (let i = 0; i < 10 && !ok(room); i++) { await sleep(1500); room = await getRoom(id) }
    return room
  }
  start() { return this.run('Dealing on encrypted data...', async () => { await this.player!.start(this.snap.id!, this.snap.room!.stake); await this.fresh(this.snap.id!, r => r.phase !== Phase.Lobby) }) }
  kick(seat: number) { return this.run('Removing that player...', async () => { await this.player!.kick(this.snap.id!, seat) }) }
  leave() {
    return this.run('Giving up your seat...', async () => {
      if (this.snap.room?.phase === Phase.Lobby) await this.player!.leave(this.snap.id!)
      this.drop()
    })
  }
  /** close the room on this screen only (the onchain seat stays) */
  drop() {
    try { localStorage.removeItem(LAST()) } catch { /* private mode */ }
    this.leaveScreen()
    this.followWallet()                 // the account may have changed during the game
    void this.refreshBalance()
  }
  private leaveScreen() {
    this.snap.match?.stop()
    this.relay?.close()
    this.relay = null
    this.set({ id: null, code: null, room: null, seat: -1, names: {}, match: null })
  }

  /** decrypt your role and walk in */
  enter() {
    return this.run('Decrypting your role. Only you can open it...', async () => {
      const match = await ChainMatch.enter(this.player!, this.relay!, this.snap.id!, this.snap.seat)
      match.onRestart = () => this.drop()
      this.set({ match })
    })
  }

  private async loop() {
    for (let i = 0; !this.closed; i++) {
      await sleep(2500)
      if (this.snap.match) continue
      if (i % 4 === 0) await this.refreshBalance()
      const id = this.snap.id
      if (id === null) continue
      try {
        const room = await getRoom(id)
        if (this.snap.id !== id || this.snap.match) continue
        const seat = this.seatIn(room)
        if (seat < 0 && room.phase === Phase.Lobby && !this.snap.busy) {
          // seen twice, so it isn't just a lagging node
          if (this.missing++ > 2) { this.drop(); this.set({ notice: 'You are no longer in that room.' }) }
          continue
        }
        this.missing = 0
        if (room.phase >= (this.snap.room?.phase ?? 0)) this.set({ room, seat: seat < 0 ? this.snap.seat : seat })
      } catch (e) { console.warn('[lobby] poll', errText(e)) }
    }
  }
  private missing = 0
}
