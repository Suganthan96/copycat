// An online match, played on the contract. To the screens and the map it looks like the bots Match.
//
//  - Roles, faces and traits come from decrypting your own handles; nobody sends them to you.
//  - During a round you queue actions (copy, challenge, stations). When the clock runs out, or you press
//    SEAL, they go out as ONE encrypted bundle. Everyone sends one, whatever they did.
//  - The room is polled. Whoever is online drives it forward (endRound, resolveVote, settle): seats take
//    turns, and the next one steps in if the first doesn't.
//  - Footsteps go through the relay, by avatar.

import { ACTIVITIES } from '../game/activities'
import { HEROES } from '../game/characters'
import { MAP_H, MAP_W, generateVillage, type StationKind } from '../game/mapData'
import { SLOTS, STATIONS, VALUES, type ChainInfo, type Listener, type MatchEvent, type MatchLike, type MatchState, type Modal } from '../game/match'
import type { Relay } from '../net/relay'
import { SEAL_SECONDS, roomCode } from './config'
import { GAME_ADDRESS } from './config'
import { NONE, Phase, Player, UNKNOWN, Winner, chainNow, errText, getRoom, sleep, type RoomView, type Secrets } from './player'

const PLAZA = { x: 36, y: 22 }
// seats around the well, left -> right on screen (same order as IsoScene.seatForMeeting), by avatar
const MEETING_ROUNDS = [3, 6]
const MEETING_SEATS = [[34, 25], [38, 25], [34, 20], [38, 20]].map(([x, y]) => ({ x, y }))
const POLL_MS = 2500
const TAKEOVER_SECONDS = 25
const map = generateVillage()

/** rounds fully resolved so far */
const resolvedOf = (r: RoomView) => (r.phase === Phase.Playing ? r.round - 1 : r.round)
/** grows as the game advances: a lagging RPC node must not take us back */
function progress(r: RoomView) {
  if (r.phase === Phase.Done) return 1e9
  const turn = resolvedOf(r) * 10 + (r.phase === Phase.Playing ? (r.round === 4 ? 5 : 0) : r.phase === Phase.Voting ? 2 : r.phase === Phase.Tallying ? 3 : 6)
  return turn * 100 + r.step * 10 + [...r.acted, ...r.voted].filter(Boolean).length
}

/** everyone computes the same scatter from the copy's public handle */
function scatter(seed: string) {
  const tiles: { x: number; y: number }[] = []
  for (let y = PLAZA.y - 7; y <= PLAZA.y + 7; y++) for (let x = PLAZA.x - 7; x <= PLAZA.x + 7; x++) {
    if (x >= 0 && y >= 0 && x < MAP_W && y < MAP_H && !map.solid[y][x]) tiles.push({ x, y })
  }
  return [0, 1, 2, 3].map(i => tiles.splice(parseInt(seed.slice(2 + i * 8, 10 + i * 8), 16) % tiles.length, 1)[0])
}

const emptyQueue = () => ({ copy: null as number | null, challenge: null as { target: number; slot: number } | null, stations: [null, null, null] as (number | null)[], timed: [false, false, false] })

export class ChainMatch implements MatchLike {
  readonly online = true
  state: MatchState
  private subs = new Set<() => void>()
  private listeners = new Map<MatchEvent, Set<Listener>>()
  private stopped = false
  private room: RoomView
  private resolved: number
  private voteSeen = 0                       // rounds whose vote we've shown
  private gatheredFor = 0                    // meeting round whose players are already seated at the well
  private gatheredAt = 0
  private applying = false                   // a round's results (stations, copy, glitch) are being shown
  private epoch: number
  private clock = 0                          // chain time - local time
  private queue = emptyQueue()
  private sealing = false
  private sealTries = 0
  private driving = false
  private stuckKey = ''
  private stuckSince = 0
  private ballot: 'none' | 'sending' | 'sent' = 'none'
  private logId = 0
  private timers: ReturnType<typeof setInterval>[] = []
  private loopRunning = false
  private pollOk = true

  private constructor(readonly player: Player, readonly relay: Relay, readonly id: bigint, readonly seat: number, room: RoomView, me: Secrets) {
    this.room = room
    this.resolved = resolvedOf(room)
    this.epoch = this.resolved
    const voting = room.phase !== Phase.Playing
    this.state = {
      me: me.avatar,
      pos: voting ? MEETING_SEATS : map.spawns.map(s => ({ x: s.x, y: s.y })),
      net: {
        room: roomCode(id), names: [],
        chain: {
          status: '', working: false, error: null, acted: 0, sealed: room.acted[seat], copy: null, challenge: null, stations: [null, null, null],
          bluff: me.known.map(k => k ?? Math.floor(Math.random() * 8)), txs: [], copyLog: [], voteLog: [], wallets: [], cancelled: false,
        },
      },
      phase: room.phase === Phase.Playing ? (this.resolved === 0 ? 'intro' : 'play') : 'meeting',
      round: room.round, timeLeft: 0, faces: [],
      players: me.looks.map((look, a) => ({
        id: a, look,
        isCopycat: a === me.avatar && me.isCopycat,
        copyUsed: false, challengeUsed: a === me.avatar && !me.canChallenge,
        known: a === me.avatar ? me.known : [null, null, null],
        marks: {}, done: [], lastStation: a === me.avatar ? this.loadLast() : null,
      })),
      glitches: HEROES.map(() => 0), misses: HEROES.map(() => 0), reach: null, station: null,
      modal: room.phase === Phase.Playing && this.resolved === 0 ? { kind: 'intro', revealed: true } : null,
      log: [], copies: [], challenges: [], votes: [], activities: [], winner: null, endReason: '',
    }
    this.say('You arrive in the village. One of the four is wearing a stolen face.')
  }

  /** decrypt your seat and join the match (also after a reload, at any point of the game) */
  static async enter(player: Player, relay: Relay, id: bigint, seat: number) {
    const room = await getRoom(id)
    const me = await player.secrets(id, seat)
    const m = new ChainMatch(player, relay, id, seat, room, me)
    await m.syncClock()
    m.run()
    return m
  }

  // the last station survives a reload (only this seat knows it, so it's kept in this browser)
  private get lastKey() { return `copycat-last-${GAME_ADDRESS}-${this.player.address}-${this.id}` }
  private loadLast(): StationKind | null {
    try { const v = localStorage.getItem(this.lastKey); return STATIONS.find(k => k === v) ?? null } catch { return null }
  }
  private saveLast(k: StationKind | null) {
    try { if (k) localStorage.setItem(this.lastKey, k); else localStorage.removeItem(this.lastKey) } catch { /* private mode */ }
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
    this.listeners.get(ev)?.forEach(fn => { try { fn(...args) } catch (err) { console.error(`[chain] ${ev} listener failed`, err) } })
  }
  private commit(patch: Partial<MatchState> = {}) { this.state = { ...this.state, ...patch }; this.subs.forEach(fn => fn()) }
  private get chain() { return this.state.net!.chain }
  private setChain(patch: Partial<ChainInfo>) {
    this.commit({ net: { ...this.state.net!, chain: { ...this.chain, ...patch } } })
  }
  private say(text: string, tone: 'info' | 'alert' | 'private' = 'info') {
    this.commit({ log: [...this.state.log, { id: ++this.logId, round: this.state.round, text, tone }].slice(-40) })
  }
  private tx(label: string, hash: string) { this.setChain({ txs: [...this.chain.txs, { label, hash }].slice(-8) }) }
  private name(a: number) { return HEROES[this.state.players[a].look].name }

  /** the map was torn down (the page may mount it again) */
  dispose() { this.listeners.clear() }
  /** leaving for good */
  stop() {
    this.stopped = true
    this.timers.forEach(t => clearInterval(t))
    this.relay.onPos = () => {}
    this.relay.onRefused = () => {}
  }

  // ---------------------------------------------------------------- the loop
  private async syncClock() {
    try { const t = await chainNow(); this.clock = Math.max(0, t.chain - t.local) } catch { /* keep the last offset */ }
  }
  private now() { return Date.now() / 1000 + this.clock }

  private run() {
    if (this.loopRunning) return
    this.loopRunning = true
    this.relay.onPos = (epoch, id, x, y) => {
      if (epoch !== this.epoch || this.state.phase === 'meeting') return     // seated at the well: nobody moves until the vote is over
      const pos = [...this.state.pos]
      pos[id] = { x, y }
      this.state = { ...this.state, pos }
      this.emit('move', id)
    }
    this.relay.onReplaced = () => this.setChain({ error: 'This game is open in another tab, which now has the movement connection. Close this tab and play in the other one.' })
    this.relay.onRefused = epoch => { if (epoch === this.epoch) this.setChain({ error: 'Another player is already moving your avatar on the movement server. The onchain game is not affected.' }) }
    this.claim()
    this.timers.push(setInterval(() => this.tick(), 500))
    void this.loop()
  }

  private claim() {
    const at = this.state.pos[this.state.me]
    this.relay.claim(this.epoch, this.state.me, at.x, at.y)
  }

  private async loop() {
    try { await this.onRoom(this.room) } catch (e) { console.warn('[chain] enter', errText(e)) }
    while (!this.stopped) {
      await sleep(POLL_MS)
      try {
        const r = await getRoom(this.id)
        if (!this.pollOk) { this.pollOk = true; this.setChain({ error: null }) }
        if (this.stopped) return
        if (progress(r) >= progress(this.room)) { this.room = r; await this.onRoom(r) }
      } catch (e) {
        console.warn('[chain] poll', errText(e))
        this.pollOk = false
        this.setChain({ error: `Sepolia isn't answering, retrying. (${errText(e)})` })
      }
      if (this.room.phase === Phase.Done && this.state.modal?.kind === 'end') return
    }
  }

  private async onRoom(r: RoomView) {
    if (r.phase === Phase.Done && r.winner === Winner.Cancelled) return this.finish(r)
    const resolved = resolvedOf(r)
    if (resolved > this.resolved) await this.applyRound(resolved)
    if ((r.phase === Phase.Playing || r.phase === Phase.Revealing || r.phase === Phase.Done) && (resolved === 3 || resolved === 6) && this.voteSeen < resolved) {
      if (this.state.phase === 'meeting') await this.showTally(r, resolved)
      this.voteSeen = resolved
    }
    if (r.phase === Phase.Playing && (this.state.phase === 'meeting' || this.state.round !== r.round) && this.state.phase !== 'intro' && this.gatheredFor !== r.round) this.startRound(r)
    if ((r.phase === Phase.Voting || r.phase === Phase.Tallying) && this.state.phase !== 'meeting') this.startMeeting(r)
    if (r.phase === Phase.Voting && this.state.phase === 'meeting') this.openMeeting()
    this.updateStatus(r)
    if (r.phase === Phase.Done) await this.finish(r)
    else void this.drive(r)
  }

  private updateStatus(r: RoomView) {
    const acted = (r.phase === Phase.Playing ? r.acted : r.voted).filter(Boolean).length
    let status = ''
    let working = true
    if (r.phase === Phase.Playing) {
      if (r.step > 0) status = `Resolving the round on encrypted data... step ${r.step} of 6`
      else if (acted === 4) status = 'All four bundles are in. Resolving the round...'
      else if (r.acted[this.seat]) status = `Your bundle is sealed onchain. Waiting for the others (${acted}/4)...`
      else if (this.sealing) status = 'Encrypting your round and sending it...'
      else { status = `Walk, act, then your round is sealed. ${acted}/4 sealed`; working = false }
    } else if (r.phase === Phase.Voting) {
      if (r.voted[this.seat]) status = `Ballot sealed onchain. Waiting for the others (${acted}/4)...`
      else { status = `${acted}/4 ballots are in`; working = this.ballot === 'sending' }
    } else if (r.phase === Phase.Tallying) status = 'Opening the totals (not the ballots)...'
    else if (r.phase === Phase.Revealing) status = 'Opening the roles and settling onchain...'
    const sealed = r.phase === Phase.Playing && (r.acted[this.seat] || this.sealing)
    if (status !== this.chain.status || acted !== this.chain.acted || sealed !== this.chain.sealed || working !== this.chain.working) {
      this.setChain({ status, acted, sealed, working })
    }
    if (r.phase === Phase.Tallying && this.state.phase === 'meeting' && this.state.modal?.kind === 'meeting') this.commit({ modal: { kind: 'wait', text: status } })
    if (this.state.modal?.kind === 'wait' && this.state.modal.text !== status && this.ballot !== 'sending') this.commit({ modal: { kind: 'wait', text: status } })
  }

  private tick() {
    const r = this.room
    if (this.state.phase === 'over') return
    const deadline = Number(r.deadline)
    const left = r.phase === Phase.Playing ? this.sealAt(r) - this.now() : r.phase === Phase.Voting ? deadline - this.now() : 0
    const timeLeft = Math.max(0, Math.ceil(left))
    if (timeLeft !== this.state.timeLeft) this.commit({ timeLeft })
    if (r.phase === Phase.Playing && r.step === 0 && timeLeft === 0 && this.resolved === resolvedOf(r) && !r.acted[this.seat] && this.now() < deadline - 3) void this.seal()
    // a meeting round is over (time's up, or everyone sealed): stop and gather at the well while the round opens
    if ((r.round === 3 || r.round === 6) && r.phase === Phase.Playing && this.state.phase === 'play' && this.gatheredFor !== r.round &&
        this.resolved === resolvedOf(r) && (timeLeft === 0 || r.acted.every(Boolean) || r.step > 0)) this.gather(r)
  }

  /** time's up in a meeting round: everyone freezes where they stand while the round opens on the map
   *  (stations, and the lights-out if someone was copied); only then do they walk to the well (seatAtWell) */
  private gather(r: RoomView) {
    this.gatheredFor = r.round
    this.gatheredAt = 0
    this.ballot = 'none'           // the contract still shows the last meeting's ballots until this vote opens
    if (this.state.modal?.kind === 'activity' || this.state.modal?.kind === 'ask') this.commit({ modal: null })
    this.commit({ phase: 'meeting', reach: null, station: null })
    this.say(`Time's up! Everyone stops where they stand while the round is opened...`, 'alert')
  }
  /** everyone to their seat A-D at the well; the ballot follows a few seconds later */
  private seatAtWell() {
    if (this.gatheredAt) return
    this.gatheredAt = Date.now()
    this.commit({ pos: MEETING_SEATS })
    this.claim()                                   // tell the movement relay (and so everyone) you're in your seat
    this.say('The lantern bell rings: everyone to the well for the town meeting.', 'alert')
    this.emit('meeting')
  }
  private sealAt(r: RoomView) { return Number(r.deadline) - Math.min(SEAL_SECONDS, r.roundSeconds / 2) }

  // ---------------------------------------------------------------- rounds
  /** send this round's one encrypted bundle */
  async seal() {
    const r = this.room
    if (this.sealing || r.phase !== Phase.Playing || r.acted[this.seat] || r.step !== 0 || this.sealTries >= 6) return
    this.sealing = true
    this.setChain({ sealed: true, error: null })
    // whatever mini-game or question is still open doesn't make it into the bundle
    if (this.state.modal?.kind === 'activity' || this.state.modal?.kind === 'ask') this.commit({ modal: null })
    this.updateStatus(r)
    const q = this.queue, round = r.round
    try {
      const receipt = await this.player.submitRound(this.id, {
        copyTarget: q.copy ?? NONE,
        challengeTarget: q.challenge?.target ?? NONE, challengeSlot: q.challenge?.slot ?? 0,
        bluff: this.chain.bluff, station: q.stations.map(v => v ?? UNKNOWN), timed: q.timed,
      })
      this.tx(`Round ${round} bundle`, receipt.transactionHash)
      if (this.room.round === round && this.room.phase === Phase.Playing) {
        this.room = { ...this.room, acted: this.room.acted.map((a, i) => a || i === this.seat) as unknown as RoomView['acted'] }
      }
      this.sealTries = 0
    } catch (e) {
      console.error('[chain] seal', e)
      this.sealTries++
      if (this.room.round === round && this.room.step === 0) this.setChain({ error: `Your round wasn't sent: ${errText(e)} Trying again.` })
      await sleep(2500)
    } finally {
      this.sealing = false
      if (!this.stopped) this.updateStatus(this.room)
    }
  }

  private async applyRound(resolved: number) {
    this.applying = true
    try { await this.showRound(resolved) } finally {
      this.applying = false
      // a meeting round: the copy played out in the village first; now everyone walks to the well
      if (this.state.phase === 'meeting' && (resolved === 3 || resolved === 6)) this.seatAtWell()
      if (this.state.phase === 'meeting' && !this.state.modal) this.openMeeting()     // the ballot comes after the copy, never before
    }
  }
  private async showRound(resolved: number) {
    this.setChain({ status: 'Decrypting the round...', working: true })
    const [res, me] = await Promise.all([this.player.roundResults(this.id), this.player.secrets(this.id, this.seat)])
    const queue = this.queue
    const target = queue.challenge?.target
    const askedFace = target === undefined ? undefined : this.state.players[target].look
    if (this.state.modal && this.state.modal.kind !== 'end') this.commit({ modal: null })
    if (this.state.phase === 'intro') this.commit({ phase: 'play' })      // the round ran out while the role card was still open

    // 1. stations, over the avatars that used them
    const shown: [number, number, number][] = []
    res.stations.forEach((code, i) => { if (code === 1 || code === 2) shown.push([Math.floor(i / 3), i % 3, code]) })
    const misses = [...this.state.misses]
    for (const [a, k, code] of shown) {
      this.say(`${code === 2 ? '✓' : '✗'} A ${this.name(a)}${a === this.state.me ? ' (you)' : ''}: ${ACTIVITIES[STATIONS[k]].name.toLowerCase()} ${code === 2 ? 'HIT' : 'MISS'}`)
      if (code === 1) misses[a]++
    }
    for (let k = 0; k < 3; k++) {
      const now = shown.filter(s => s[1] === k)
      now.forEach(([a, st, code]) => this.emit('activity', a, code === 2 ? 1 : 0, st))
      if (now.length) await sleep(1500)
    }

    // the station you used last (the contract ignores the same one twice in a row); a copy wipes it
    const usedNow = shown.find(s => s[0] === this.state.me)
    const last = res.copiedFace < HEROES.length ? null : usedNow ? STATIONS[usedNow[1]] : this.state.players[this.state.me].lastStation
    this.saveLast(last)

    // 2. the copy: faces, avatars and positions all change under cover of the blackout
    const copied = res.copiedFace < HEROES.length
    const oldMe = this.state.players[this.state.me]
    const marks = copied ? {} : { ...oldMe.marks }
    if (!copied && target !== undefined && me.challenged) marks[target] = me.match ? 'match' : 'mismatch'
    this.resolved = resolved
    this.epoch = resolved
    const meeting = resolved === 3 || resolved === 6
    const pos = copied ? scatter(res.seed) : this.state.pos
    this.queue = emptyQueue()
    this.sealTries = 0
    this.commit({
      me: me.avatar, pos, reach: null,
      misses: copied ? HEROES.map(() => 0) : misses,
      players: me.looks.map((look, a) => ({
        id: a, look,
        isCopycat: a === me.avatar && me.isCopycat, copyUsed: false,
        challengeUsed: a === me.avatar && !me.canChallenge,
        known: a === me.avatar ? me.known : [null, null, null],
        marks: a === me.avatar ? marks : {}, done: [], lastStation: a === me.avatar ? last : null,
      })),
      challenges: target !== undefined && me.challenged
        ? [...this.state.challenges, { round: resolved, by: me.avatar, target, slot: queue.challenge!.slot, claim: -1, match: me.match }]
        : this.state.challenges,
    })
    // a new stolen face means new unknowns to bluff about
    this.setChain({
      copy: null, challenge: null, stations: [null, null, null], sealed: false,
      bluff: copied && me.isCopycat ? me.known.map(k => k ?? Math.floor(Math.random() * 8)) : this.chain.bluff.map((b, k) => me.known[k] ?? b),
      copyLog: copied ? [...this.chain.copyLog, { round: resolved, face: res.copiedFace }] : this.chain.copyLog,
    })
    this.claim()
    if (copied) {
      this.say(`🕯 The lanterns go out... When they come back, there are TWO ${HEROES[res.copiedFace].name}s, and everyone has been moved to a new spot so the Copycat can't be followed.`, 'alert')
      if (me.isCopycat && me.look !== oldMe.look) {
        const k = me.known.findIndex(v => v !== null)
        if (k >= 0) this.say(`You took the ${HEROES[me.look].name}'s face and learned its ${SLOTS[k]}: ${VALUES[k][me.known[k]!]}.`, 'private')
      }
      this.emit('blackout')
      await sleep(2300)
    } else if (!meeting) this.emit('marks')

    // 3. the glitch
    if (res.glitchFace < HEROES.length) {
      this.say('⚡ Someone just glitched! Did you see who?', 'alert')
      me.looks.forEach((look, a) => { if (look === res.glitchFace) this.emit('glitch', a) })
      await sleep(1700)
    }

    // 4. your challenge
    if (queue.challenge && me.challenged) {
      const { slot } = queue.challenge
      this.say(`Your challenge: ${HEROES[askedFace!].name}'s ${SLOTS[slot]} → ${me.match ? 'MATCH ✓' : 'MISMATCH ✗'} (only you know).`, 'private')
      this.commit({ modal: { kind: 'result', target: target!, slot, claim: -1, match: me.match, face: askedFace } })
    }
  }

  private startRound(r: RoomView) {
    const fresh = this.state.round !== r.round || this.state.phase === 'meeting'
    this.commit({ phase: 'play', round: r.round, timeLeft: Math.max(0, Math.ceil(this.sealAt(r) - this.now())) })
    if (fresh) {
      if (this.state.modal && !['tally', 'result'].includes(this.state.modal.kind)) this.commit({ modal: null })
      this.say(`Round ${r.round} begins.`)
    }
  }

  // ---------------------------------------------------------------- meetings
  private startMeeting(r: RoomView) {
    this.ballot = r.voted[this.seat] ? 'sent' : 'none'
    this.commit({ phase: 'meeting', round: r.round })
    this.gatheredAt = 0
    this.seatAtWell()
    setTimeout(() => this.openMeeting(), 2000)        // in case the map isn't there to seat everyone
  }
  private openMeeting() {
    const r = this.room
    // with under 25 s of voting left (a late arrival, a slow decrypt), the ballot opens at once
    const late = Number(r.deadline) - this.now() < 25
    if (this.state.phase !== 'meeting' || r.phase !== Phase.Voting || this.ballot === 'sending') return
    if (this.state.modal && !(late && this.state.modal.kind !== 'meeting' && this.state.modal.kind !== 'wait')) return
    if (!late) {
      if (this.applying) return
      if (!this.gatheredAt) return                    // not at the well yet: seatAtWell opens it
      const wait = this.gatheredAt + 4000 - Date.now()
      if (wait > 0) { setTimeout(() => this.openMeeting(), wait); return }
    }
    if (r.voted[this.seat] || this.ballot === 'sent') this.commit({ modal: { kind: 'wait', text: this.chain.status } })
    else this.commit({ modal: { kind: 'meeting', seats: [0, 1, 2, 3], choice: undefined } })
  }

  private async showTally(r: RoomView, round: number) {
    const any = r.voted.some(Boolean)
    const counts = any ? await this.player.tally(this.id) : [0, 0, 0, 0]
    const eliminated = r.eliminated === NONE ? null : r.eliminated
    this.setChain({ voteLog: [...this.chain.voteLog, { round, counts, eliminated }] })
    this.say(eliminated === null ? 'The vote is split. Nobody is sent away.' : `The village sends away a ${this.name(eliminated)}...`, 'alert')
    this.commit({ modal: { kind: 'tally', votes: {}, counts, eliminated, final: round === 6 && eliminated === null } })
  }

  // ---------------------------------------------------------------- the end
  private async finish(r: RoomView) {
    if (this.state.phase === 'over') return
    const cancelled = r.winner === Winner.Cancelled
    if (!cancelled) {
      const rev = await this.player.reveal(this.id)
      const seatOf = [0, 1, 2, 3].map(a => rev.avatar.indexOf(a))
      this.commit({
        players: this.state.players.map(p => ({ ...p, isCopycat: rev.isCopycat[seatOf[p.id]] })),
        net: {
          ...this.state.net!,
          names: seatOf.map(s => this.relay.names[r.players[s].toLowerCase()] ?? `Player ${s + 1}`),
          chain: { ...this.chain, wallets: seatOf.map(s => r.players[s]), status: '', working: false, error: null },
        },
      })
    }
    const crew = r.winner === Winner.Crew
    const open = this.state.modal?.kind === 'tally'          // let them read the count first
    this.commit({
      phase: 'over', winner: cancelled ? null : crew ? 'crew' : 'copycat',
      endReason: cancelled ? 'The game stalled and was cancelled. Any stakes were refunded.'
        : crew ? 'The Copycat was voted out.' : r.eliminated !== NONE ? 'An innocent villager was voted out.' : 'Six rounds passed and the Copycat was never caught.',
      ...(open ? {} : { modal: { kind: 'end' } as Modal }),
    })
    this.setChain({ cancelled, status: '', working: false })
    if (!cancelled) this.say(crew ? '🎉 The Crew win!' : '🐱 The Copycat wins!', 'alert')
  }

  // ---------------------------------------------------------------- moving the room forward
  /** one seat at a time does the shared work; the others step in if nothing happens */
  private async drive(r: RoomView) {
    const now = this.now(), deadline = Number(r.deadline)
    const due =
      r.phase === Phase.Playing ? (r.step > 0 || r.acted.every(Boolean) || now > deadline + 3)
      : r.phase === Phase.Voting ? now > deadline + 3
      : r.phase === Phase.Tallying || r.phase === Phase.Revealing
    if (!due || this.driving) return
    const key = `${progress(r)}`
    if (this.stuckKey !== key) { this.stuckKey = key; this.stuckSince = now }
    const turn = (this.seat - resolvedOf(r) % 4 + 4) % 4
    if (now - this.stuckSince < turn * TAKEOVER_SECONDS) return
    this.driving = true
    try {
      if (r.phase === Phase.Playing) { await this.player.endRound(this.id, r.step) }
      else if (r.phase === Phase.Voting) await this.player.closeVote(this.id)
      else if (r.phase === Phase.Tallying) this.tx('Vote resolved with proof', (await this.player.resolveVote(this.id)).transactionHash)
      else this.tx('Roles revealed, game settled', (await this.player.settle(this.id)).transactionHash)
    } catch (e) {
      // usually someone else got there first; the next poll will tell
      console.info('[chain] drive', errText(e))
      await sleep(4000)
    } finally { this.driving = false }
  }

  // ---------------------------------------------------------------- MatchLike
  get paused() { return this.state.phase !== 'play' || this.state.modal !== null }
  private get canAct() { return this.state.phase === 'play' && this.room.phase === Phase.Playing && this.resolved === resolvedOf(this.room) && !this.sealing && !this.room.acted[this.seat] && this.room.step === 0 }

  setReach(id: number | null) { if (this.state.reach !== id) this.commit({ reach: id }) }
  setStation(kind: StationKind | null) { if (this.state.station !== kind) this.commit({ station: kind }) }
  canActivity(by: number, kind: StationKind | null) { return kind !== null && by === this.state.me && this.canAct && this.queue.stations.every(s => s === null) && this.state.players[by].lastStation !== kind }
  startActivity() {
    const k = this.state.station
    if (!this.paused && this.canActivity(this.state.me, k)) this.commit({ modal: { kind: 'activity', station: k!, result: null } })
  }
  finishActivity(choice: number, timed: boolean) {
    const m = this.state.modal
    if (m?.kind !== 'activity' || m.result || !this.canAct) return
    const k = STATIONS.indexOf(m.station)
    this.queue.stations[k] = choice
    this.queue.timed[k] = timed
    this.setChain({ stations: [...this.queue.stations] })
    // you know your own trait, so you know your result now; everyone else sees it when the round opens
    const known = this.state.players[this.state.me].known[k]
    const guess = known === null, wrong = !guess && choice !== known, hit = !guess && !wrong && timed
    const verdict = guess ? 'a guess (HIT if it is right)' : hit ? 'HIT ✓' : wrong ? 'MISS ✗ (wrong answer)' : 'MISS ✗ (bad timing)'
    this.say(`${ACTIVITIES[m.station].name}: ${verdict}. The others see it when the round opens.`, 'private')
    this.commit({
      modal: { ...m, result: { hit, wrong, late: !timed, regained: false, sealed: true, guess } },
      players: this.state.players.map(p => (p.id === this.state.me ? { ...p, done: [...p.done, m.station] } : p)),
    })
  }
  canCopy(by: number, target: number | null) {
    const p = this.state.players
    // no copying in a round that ends in a meeting: faces only change out in the village, never at the well
    return target !== null && by === this.state.me && target !== by && this.canAct && p[by].isCopycat && p[target].look !== p[by].look && !MEETING_ROUNDS.includes(this.state.round)
  }
  canChallenge(by: number, target: number | null) { return target !== null && by === this.state.me && target !== by && this.canAct && !this.state.players[by].challengeUsed }

  revealRole() {}
  begin() {
    this.commit({ phase: 'play', modal: null, round: this.room.round })
    this.say('Round 1 begins. Walk around, get close, and find out who is fake.')
    void this.onRoom(this.room)
  }
  youCopy() {
    const t = this.state.reach
    if (this.paused || !this.canCopy(this.state.me, t)) return
    this.queue.copy = t
    this.setChain({ copy: t })
    // you wear the stolen face right away, on your screen only. The others see the lights go out when the
    // round ends: a copy can't be its own transaction, or its sender would be known as the Copycat
    const face = this.state.players[t!].look
    this.commit({ players: this.state.players.map(p => (p.id === this.state.me ? { ...p, look: face } : p)) })
    this.emit('glitch', this.state.me)
    this.say(`You take the ${HEROES[face].name}'s face. Only you see it for now: for everyone else the lights go out when the round ends, and then you learn one of its traits.`, 'private')
    this.sealIfDone()
  }
  askChallenge() {
    const t = this.state.reach
    if (!this.paused && this.canChallenge(this.state.me, t)) {
      this.commit({ modal: { kind: 'ask', target: t! } })
      // start encrypting now: by the time a trait is picked, it's ready
      const ready = this.player.prepareChallenge(t!)
      ready.catch(() => {})
      this.ready = { target: t!, ready }
    }
  }
  private ready: { target: number; ready: ReturnType<Player['prepareChallenge']> } | null = null
  /** an instant challenge: its own transaction, and only you can open the verdict (about 20-30 s) */
  challengeSlot(slot: number) {
    const m = this.state.modal
    if (m?.kind !== 'ask') return
    this.commit({ modal: null })
    if (!this.canAct) return
    const target = m.target, face = this.state.players[target].look, round = this.state.round
    const setUsed = (used: boolean) => this.commit({ players: this.state.players.map(p => (p.id === this.state.me ? { ...p, challengeUsed: used } : p)) })
    setUsed(true)
    this.say(`🔒 You challenge this ${this.name(target)} on ${SLOTS[slot]}. Encrypting and asking... the verdict comes in a few seconds, for your eyes only.`, 'private')
    void (async () => {
      try {
        const pre = this.ready?.target === target ? this.ready.ready : undefined
        this.ready = null
        const t0 = Date.now()
        const r = await this.player.challenge(this.id, target, slot, pre)
        console.info(`[chain] challenge verdict in ${((Date.now() - t0) / 1000).toFixed(1)} s`)
        this.tx(`Challenge (round ${round})`, r.hash)
        if (!r.valid) { this.say('That challenge did not go through (you had none left).', 'private'); return }
        const marks = { ...this.state.players[this.state.me].marks, [target]: r.match ? 'match' as const : 'mismatch' as const }
        this.commit({
          players: this.state.players.map(p => (p.id === this.state.me ? { ...p, marks } : p)),
          challenges: [...this.state.challenges, { round, by: this.state.me, target, slot, claim: -1, match: r.match }],
        })
        this.emit('marks')
        this.say(`Your challenge: ${HEROES[face].name}'s ${SLOTS[slot]} → ${r.match ? 'MATCH ✓' : 'MISMATCH ✗'} (only you know).`, 'private')
        if (!this.state.modal && this.state.phase === 'play') this.commit({ modal: { kind: 'result', target, slot, claim: -1, match: r.match, face } })
        this.sealIfDone()
      } catch (e) {
        console.error('[chain] challenge', e)
        setUsed(false)
        this.setChain({ error: `Your challenge didn't go through: ${errText(e)}` })
      }
    })()
  }
  answerChallenge() {}
  /** station done and challenge queued (or already used): nothing left this round, so send it now */
  private sealIfDone() {
    const me = this.state.players[this.state.me]
    const station = this.queue.stations.some(v => v !== null)
    if (this.canAct && station && (me.challengeUsed || this.queue.copy !== null)) setTimeout(() => { if (this.canAct && this.state.modal?.kind !== 'activity') void this.seal() }, 1200)
  }
  canSealNow() { return this.canAct }
  sealNow() { if (this.canAct) void this.seal() }
  closeModal() {
    const k = this.state.modal?.kind
    if (k === 'ask' || k === 'result' || k === 'activity') this.commit({ modal: null })
    if (k === 'activity') this.sealIfDone()
    if (k === 'result') this.openMeeting()
  }
  setBluff(slot: number, value: number) {
    if (!this.canAct) return
    this.setChain({ bluff: this.chain.bluff.map((b, i) => (i === slot ? value : b)) })
  }
  seatsReady() { this.openMeeting() }
  pickVote(choice: number | null) { if (this.state.modal?.kind === 'meeting') this.commit({ modal: { ...this.state.modal, choice } }) }
  async castVote() {
    const m = this.state.modal
    if (m?.kind !== 'meeting' || m.choice === undefined || this.ballot !== 'none') return
    this.ballot = 'sending'
    this.commit({ modal: { kind: 'wait', text: 'Encrypting your ballot and sending it...' } })
    for (let tries = 1; ; tries++) {
      try {
        const r = await this.player.vote(this.id, m.choice ?? NONE)
        this.tx('Sealed ballot', r.transactionHash)
        this.ballot = 'sent'
        this.setChain({ error: null })
        this.updateStatus(this.room)
        return
      } catch (e) {
        console.error('[chain] vote', e)
        if (tries < 3 && this.room.phase === Phase.Voting && !this.room.voted[this.seat]) { await sleep(3000); continue }
        this.ballot = 'none'
        this.setChain({ error: `Your ballot wasn't sent: ${errText(e)}` })
        if (this.room.phase === Phase.Voting) this.commit({ modal: m })
        return
      }
    }
  }
  afterTally() {
    if (this.state.modal?.kind !== 'tally') return
    if (this.state.phase === 'over') this.commit({ modal: { kind: 'end' } })
    else if (this.room.phase === Phase.Playing) { this.commit({ modal: null }); this.startRound(this.room) }
    else this.commit({ modal: { kind: 'wait', text: this.chain.status || 'Opening the roles...' } })
  }
  onRestart: () => void = () => {}
  restart() { this.onRestart() }
  moved(x: number, y: number) {
    const pos = [...this.state.pos]
    pos[this.state.me] = { x, y }
    this.state = { ...this.state, pos }
    this.relay.move(this.epoch, x, y)
  }
  goalFor() { return undefined }
  botAct() {}
}
