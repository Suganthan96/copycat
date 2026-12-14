// Copycat match rules, run locally (no contract yet). One human (YOU) + three bots.
//
// The UI (React) reads `state`; the map (Phaser IsoScene) listens to events and reports positions.
// Everything here mirrors GAMEDESIGN.md so the store can later be swapped for the FHEVM contract.
//
//  Deal       one random player is the Copycat (can be you). Every face (Mage, Knight, Ranger, Brawler)
//             has 3 secret traits. Crew know their own face's traits; the Copycat wears a stolen face
//             and knows none of its traits.
//  Rounds     6 x 40 s of free movement.
//  Copy       Copycat only, unlimited, must stand next to the target. The Copycat takes the target's look
//             and learns ONE of that face's traits (forgetting the old face). The lanterns go out and
//             everyone is scattered, so nobody can tell the two look-alikes apart.
//  Challenge  everyone, once, next to the target. Ask for one trait; the target answers; only the
//             challenger learns MATCH / MISMATCH.
//  Glitch     end of each round: 50% chance the Copycat's stolen face flickers. No marker is left
//             behind and the log doesn't say who - you have to see it happen.
//  Activities archery / cauldron / bell near the plaza, one per round, not the same one twice in a row. Each tests one trait of the
//             face you wear in public (HIT / MISS floats over your head); a HIT gives your challenge back.
//             See activities.ts.
//  Meetings   after rounds 3 and 6: sealed vote. Copycat out = Crew win. Innocent out = Copycat wins.
//             Tie = nobody out. Copycat still around after round 6 = Copycat wins.

import { HEROES, YOU } from './characters'
import { ACTIVITIES, BOT_TIMING } from './activities'
import type { StationKind } from './mapData'

export const SLOTS = ['Rune', 'Colour', 'Number'] as const
export const VALUES: string[][] = [
  ['☀ Sun', '☾ Moon', '★ Star', '♠ Spade', '♣ Club', '♥ Heart', '♦ Gem', '⚡ Bolt'],
  ['Red', 'Blue', 'Green', 'Gold', 'Purple', 'White', 'Black', 'Pink'],
  ['1', '2', '3', '4', '5', '6', '7', '8'],
]
export const ROUNDS = 6
export const ROUND_SECONDS = 40
export const MEETINGS = [3, 6]

export type Mark = 'match' | 'mismatch'

export interface Player {
  id: number
  look: number                  // which hero face this player currently shows
  isCopycat: boolean
  copyUsed: boolean
  challengeUsed: boolean
  known: (number | null)[]      // what this player knows about the traits of the face they wear
  marks: Record<number, Mark>   // private challenge results (only this player sees them)
  done: StationKind[]           // activities used this round (one at most)
  lastStation: StationKind | null   // the station used last: not allowed twice in a row (a copy wipes it)
}

export type Modal =
  | { kind: 'intro'; revealed: boolean }
  | { kind: 'ask'; target: number }
  | { kind: 'answer'; by: number; slot: number }
  | { kind: 'result'; target: number; slot: number; claim: number; match: boolean; face?: number }   // claim -1: the answer itself stays encrypted
  | { kind: 'meeting'; seats: number[]; choice: number | null | undefined }
  | { kind: 'tally'; votes: Record<number, number | null>; eliminated: number | null; final: boolean; counts?: number[] }   // counts: onchain, only totals are opened
  | { kind: 'end' }
  | { kind: 'wait'; text: string }          // online: you acted, waiting on someone else
  | { kind: 'activity'; station: StationKind; result: ActivityResult | null }   // the mini-game

/** how an activity went: hit, or why it missed */
export interface ActivityResult { hit: boolean; wrong: boolean; late: boolean; regained: boolean; sealed?: boolean; guess?: boolean }   // sealed: onchain, others see it when the round resolves; guess: you can't know (an unknown trait)
export interface ActivityEvent { round: number; by: number; station: StationKind; choice: number; hit: boolean }

export interface LogLine { id: number; round: number; text: string; tone: 'info' | 'alert' | 'private' }
export interface CopyEvent { round: number; by: number; target: number; look: number; slot: number }
export interface ChallengeEvent { round: number; by: number; target: number; slot: number; claim: number; match: boolean }
export interface VoteEvent { round: number; votes: Record<number, number | null>; eliminated: number | null }

/** what the onchain HUD shows */
export interface ChainInfo {
  status: string                // what is happening on Sepolia right now
  working: boolean
  error: string | null
  acted: number                 // how many bundles / ballots are in (out of 4)
  sealed: boolean               // your bundle for this round is sent (or on its way)
  copy: number | null           // queued for this round: avatar to copy
  challenge: { target: number; slot: number } | null
  stations: (number | null)[]   // queued answers: archery / cauldron / bell
  bluff: number[]               // the Copycat's answers if challenged
  txs: { label: string; hash: string }[]
  copyLog: { round: number; face: number }[]
  voteLog: { round: number; counts: number[]; eliminated: number | null }[]
  wallets: string[]             // by avatar, once the game is over
  cancelled: boolean
}

/** online-only extras (null when playing with bots) */
export interface NetInfo {
  room: string
  names: string[]               // by player id; only filled in once the game is over
  chain: ChainInfo
}

export interface MatchState {
  me: number                    // which player id is you (online it changes after every blackout)
  pos: { x: number; y: number }[]   // online: avatar tiles from the server (empty with bots)
  net: NetInfo | null
  phase: 'intro' | 'play' | 'meeting' | 'over'
  round: number
  timeLeft: number
  faces: number[][]             // faces[look] = [rune, colour, number]
  players: Player[]
  glitches: number[]            // public glitch count per player entity (reset by a blackout)
  misses: number[]              // public activity misses per player entity (reset by a blackout)
  reach: number | null          // the avatar YOU can touch right now (reported by the map)
  station: StationKind | null   // the activity station YOU stand next to (reported by the map)
  modal: Modal | null
  log: LogLine[]
  copies: CopyEvent[]
  challenges: ChallengeEvent[]
  votes: VoteEvent[]
  activities: ActivityEvent[]
  winner: 'crew' | 'copycat' | null
  endReason: string
}

// 'move' and 'sync' are online only: another avatar stepped / snap everything to the server's state
// 'activity' (id, hit 1/0, station index): someone used a station
export type MatchEvent = 'look' | 'blackout' | 'glitch' | 'meeting' | 'marks' | 'reset' | 'move' | 'sync' | 'activity'
export const STATIONS: StationKind[] = ['archery', 'cauldron', 'bell']

/** what a bot is walking toward this round */
export type BotGoal =
  | { kind: 'copy' | 'challenge'; target: number }
  | { kind: 'activity'; station: StationKind }
export type Listener = (...args: number[]) => void

/** what the screens and the map need from a match, whether it runs locally with bots or on the server */
export interface MatchLike {
  readonly online: boolean
  state: MatchState
  readonly paused: boolean
  subscribe(fn: () => void): () => void
  getSnapshot(): MatchState
  on(ev: MatchEvent, fn: Listener): () => void
  dispose(): void
  setReach(id: number | null): void
  setStation(kind: StationKind | null): void
  canActivity(by: number, kind: StationKind | null): boolean
  startActivity(): void
  /** YOU picked `choice` and stopped the timing bar (`timed` = inside the gold zone) */
  finishActivity(choice: number, timed: boolean): void
  canCopy(by: number, target: number | null): boolean
  canChallenge(by: number, target: number | null): boolean
  revealRole(): void
  begin(): void
  youCopy(): void
  askChallenge(): void
  challengeSlot(slot: number): void
  answerChallenge(claim: number): void
  closeModal(): void
  seatsReady(seats: number[]): void
  /** online: end your turn now, so the round (and your results) can open sooner */
  sealNow?(): void
  canSealNow?(): boolean
  pickVote(choice: number | null): void
  castVote(): void
  afterTally(): void
  restart(): void
  /** you stepped onto a tile (online: tell the server) */
  moved(x: number, y: number): void
  // bots (local only)
  goalFor(id: number): BotGoal | undefined
  botAct(id: number): void
}

const rand = (n: number) => Math.floor(Math.random() * n)
const pickOne = <T,>(arr: T[]) => arr[rand(arr.length)]

export class Match implements MatchLike {
  readonly online = false
  state!: MatchState
  private subs = new Set<() => void>()
  private listeners = new Map<MatchEvent, Set<Listener>>()
  private timer: number | null = null
  private logId = 0
  // bots' plan for this round: who they are walking toward, and why
  private goals = new Map<number, BotGoal>()

  /** roundSeconds: 40 normally; `?play&fast` uses 10 for quick demos */
  constructor(private roundSeconds = ROUND_SECONDS) { this.deal() }

  // ------------------------------------------------------------ store plumbing (React + Phaser)
  subscribe = (fn: () => void) => { this.subs.add(fn); return () => { this.subs.delete(fn) } }
  getSnapshot = () => this.state
  on(ev: MatchEvent, fn: Listener) {
    if (!this.listeners.has(ev)) this.listeners.set(ev, new Set())
    this.listeners.get(ev)!.add(fn)
    return () => { this.listeners.get(ev)!.delete(fn) }
  }
  private emit(ev: MatchEvent, ...args: number[]) {
    // one broken listener must never stop the others (or the match)
    this.listeners.get(ev)?.forEach(fn => { try { fn(...args) } catch (err) { console.error(`[match] ${ev} listener failed`, err) } })
  }
  private commit(patch: Partial<MatchState> = {}) {
    this.state = { ...this.state, ...patch }
    this.subs.forEach(fn => fn())
  }
  private say(text: string, tone: LogLine['tone'] = 'info') {
    this.state.log = [...this.state.log, { id: ++this.logId, round: this.state.round, text, tone }].slice(-40)
  }

  // ------------------------------------------------------------ deal
  deal() {
    const copycat = rand(HEROES.length)
    const faces = HEROES.map(() => SLOTS.map(() => rand(8)))
    const players: Player[] = HEROES.map((_, i) => ({
      id: i,
      look: i,
      isCopycat: i === copycat,
      copyUsed: false,
      challengeUsed: false,
      known: i === copycat ? [null, null, null] : [...faces[i]],
      marks: {},
      done: [],
      lastStation: null,
    }))
    this.goals.clear()
    this.state = {
      me: YOU, pos: [], net: null,
      phase: 'intro', round: 1, timeLeft: this.roundSeconds, faces, players,
      glitches: HEROES.map(() => 0), misses: HEROES.map(() => 0), reach: null, station: null,
      modal: { kind: 'intro', revealed: false },
      log: [], copies: [], challenges: [], votes: [], activities: [], winner: null, endReason: '',
    }
    this.logId = 0
    this.say('You arrive in the village. One of the four is wearing a stolen face.')
  }

  restart() {
    this.stopTimer()
    this.deal()
    this.commit()
    this.emit('reset')
  }

  revealRole() {
    if (this.state.modal?.kind === 'intro') this.commit({ modal: { kind: 'intro', revealed: true } })
  }

  begin() {
    this.commit({ phase: 'play', modal: null })
    this.planBots()
    this.startTimer()
    this.say('Round 1 begins. Walk around, get close, and find out who is fake.')
    this.commit()
  }

  // ------------------------------------------------------------ helpers
  get you() { return this.state.players[YOU] }
  lookName(look: number) { return HEROES[look].name }
  nameOf(id: number) { return this.lookName(this.state.players[id].look) }
  twinsOf(id: number) { return this.state.players.filter(p => p.id !== id && p.look === this.state.players[id].look).map(p => p.id) }
  /** true while something needs the player's attention: the map freezes */
  get paused() { return this.state.phase !== 'play' || this.state.modal !== null }

  moved() {}

  setReach(id: number | null) {
    if (this.state.reach !== id) this.commit({ reach: id })
  }

  setStation(kind: StationKind | null) {
    if (this.state.station !== kind) this.commit({ station: kind })
  }

  // ------------------------------------------------------------ activities (activities.ts)
  canActivity(by: number, kind: StationKind | null) {
    const p = this.state.players[by]
    return kind !== null && p.done.length === 0 && p.lastStation !== kind
  }

  /** YOU press F next to a station: open its mini-game */
  startActivity() {
    const k = this.state.station
    if (this.paused || !this.canActivity(YOU, k)) return
    this.commit({ modal: { kind: 'activity', station: k!, result: null } })
  }

  finishActivity(choice: number, timed: boolean) {
    const m = this.state.modal
    if (m?.kind !== 'activity' || m.result) return
    const result = this.resolveActivity(YOU, m.station, choice, timed)
    this.commit({ modal: { ...m, result } })
  }

  private resolveActivity(id: number, station: StationKind, choice: number, timed: boolean): ActivityResult {
    const p = this.state.players[id]
    const slot = ACTIVITIES[station].slot
    const wrong = choice !== this.state.faces[p.look][slot]
    const hit = !wrong && timed
    const regained = hit && p.challengeUsed
    p.done = [...p.done, station]
    p.lastStation = station
    if (regained) p.challengeUsed = false
    if (!hit) this.state.misses = this.state.misses.map((n, i) => (i === id ? n + 1 : n))
    this.state.players = [...this.state.players]
    this.state.activities = [...this.state.activities, { round: this.state.round, by: id, station, choice, hit }]
    if (id === YOU) {
      const what = ACTIVITIES[station].name
      this.say(hit
        ? `${what}: HIT!${regained ? ' Your challenge is ready again.' : ''}`
        : `${what}: MISS (${wrong ? 'wrong answer' : 'bad timing'}). Anyone watching saw it.`, 'private')
    }
    this.commit()
    this.emit('activity', id, hit ? 1 : 0, STATIONS.indexOf(station))
    return { hit, wrong, late: !timed, regained }
  }

  // ------------------------------------------------------------ timer / rounds
  private startTimer() {
    this.stopTimer()
    this.timer = window.setInterval(() => {
      if (this.paused) return
      const t = this.state.timeLeft - 1
      if (t <= 0) this.endRound()
      else this.commit({ timeLeft: t })
    }, 1000)
  }
  private stopTimer() { if (this.timer !== null) { clearInterval(this.timer); this.timer = null } }
  /** the map was torn down: stop the clock and forget the map's listeners (React keeps its own subscription) */
  dispose() { this.stopTimer(); this.listeners.clear() }

  private endRound() {
    this.rollGlitch()
    if (MEETINGS.includes(this.state.round)) {
      this.state.phase = 'meeting'
      this.say(`Round ${this.state.round} is over. The lantern bell rings: town meeting at the well!`, 'alert')
      this.commit({ timeLeft: 0 })
      this.emit('meeting')          // the map seats everyone and calls seatsReady()
    } else this.nextRound()
  }

  private nextRound() {
    const round = this.state.round + 1
    this.state.players = this.state.players.map(p => ({ ...p, done: [] }))
    this.commit({ phase: 'play', round, timeLeft: this.roundSeconds, modal: null })
    this.say(`Round ${round} begins.`)
    this.planBots()
    this.commit()
  }

  private rollGlitch() {
    // the Copycat's stolen face is unstable: 50% chance to flicker at the end of every round
    const cc = this.state.players.find(p => p.isCopycat)!
    if (Math.random() >= 0.5) return
    this.state.glitches = this.state.glitches.map((g, i) => (i === cc.id ? g + 1 : g))   // bots' memory only
    this.say('⚡ Someone just glitched! Did you see who?', 'alert')
    this.commit()
    this.emit('glitch', cc.id)
  }

  // ------------------------------------------------------------ copy
  canCopy(by: number, target: number | null) {
    const p = this.state.players[by]
    return target !== null && p.isCopycat && this.state.players[target].look !== p.look   // unlimited copies
  }

  copy(by: number, target: number) {
    if (!this.canCopy(by, target)) return
    const p = this.state.players[by], t = this.state.players[target]
    const slot = rand(3)
    p.look = t.look
    p.known = [null, null, null]
    p.known[slot] = this.state.faces[t.look][slot]
    p.copyUsed = true
    this.state.copies = [...this.state.copies, { round: this.state.round, by, target, look: t.look, slot }]
    // the blackout scatters everyone. A private challenge result only survives if you can still tell
    // who it was about: results on the Copycat (it changed face) and on the copied face (now two
    // look-alikes) are lost; results on anyone else are kept.
    const blurred = new Set([by, target])
    this.state.players.forEach(pl => {
      pl.marks = Object.fromEntries(Object.entries(pl.marks).filter(([id]) => !blurred.has(Number(id))))
      pl.lastStation = null       // or a look-alike's next station could give it away
    })
    this.state.glitches = this.state.glitches.map(() => 0)
    this.state.misses = this.state.misses.map(() => 0)
    this.state.players = [...this.state.players]
    this.say(`🕯 The lanterns go out... When they come back, there are TWO ${this.lookName(t.look)}s!`, 'alert')
    if (by === YOU) this.say(`You copied the ${this.lookName(t.look)} and learned its ${SLOTS[slot]}: ${VALUES[slot][p.known[slot]!]}.`, 'private')
    this.commit()
    this.emit('look', by)
    this.emit('blackout')
    this.emit('marks')
  }

  // ------------------------------------------------------------ challenge
  canChallenge(by: number, target: number | null) {
    return target !== null && !this.state.players[by].challengeUsed
  }

  /** what a player would answer when asked about a slot of the face they wear */
  private claimFor(id: number, slot: number) {
    const k = this.state.players[id].known[slot]
    return k ?? rand(8)            // the Copycat bluffs when it doesn't know
  }

  private resolveChallenge(by: number, target: number, slot: number, claim: number) {
    const t = this.state.players[target]
    const match = claim === this.state.faces[t.look][slot]
    const p = this.state.players[by]
    p.challengeUsed = true
    p.marks = { ...p.marks, [target]: match ? 'match' : 'mismatch' }
    this.state.challenges = [...this.state.challenges, { round: this.state.round, by, target, slot, claim, match }]
    this.state.players = [...this.state.players]
    return match
  }

  /** YOU start a challenge on whoever is in reach -> pick a slot */
  askChallenge() {
    const target = this.state.reach
    if (this.paused || !this.canChallenge(YOU, target)) return
    this.commit({ modal: { kind: 'ask', target: target! } })
  }

  /** YOU picked the slot; the bot target answers */
  challengeSlot(slot: number) {
    const m = this.state.modal
    if (m?.kind !== 'ask') return
    const claim = this.claimFor(m.target, slot)
    const match = this.resolveChallenge(YOU, m.target, slot, claim)
    this.say(`You challenged a ${this.nameOf(m.target)}: "${SLOTS[slot]}?" They said ${VALUES[slot][claim]} → ${match ? 'MATCH ✓' : 'MISMATCH ✗'} (only you know).`, 'private')
    this.commit({ modal: { kind: 'result', target: m.target, slot, claim, match } })
    this.emit('marks')
  }

  /** YOU were challenged by a bot and picked an answer */
  answerChallenge(claim: number) {
    const m = this.state.modal
    if (m?.kind !== 'answer') return
    this.resolveChallenge(m.by, YOU, m.slot, claim)
    this.say(`You answered "${VALUES[m.slot][claim]}". Only the challenger knows if it matched.`, 'private')
    this.commit({ modal: null })
  }

  closeModal() {
    const m = this.state.modal
    // an activity can be left before playing it (nothing used), or closed after its result
    if (m && (m.kind === 'ask' || m.kind === 'result' || m.kind === 'activity')) this.commit({ modal: null })
  }

  // ------------------------------------------------------------ YOU: copy whoever is in reach
  youCopy() {
    if (this.paused) return
    const t = this.state.reach
    if (t !== null && this.canCopy(YOU, t)) this.copy(YOU, t)
  }

  // ------------------------------------------------------------ bots
  /** decide what each bot wants to do this round */
  private planBots() {
    this.goals.clear()
    const r = this.state.round
    for (const p of this.state.players) {
      if (p.id === YOU) continue
      const others = this.state.players.filter(o => o.id !== p.id)
      if (p.isCopycat && r >= 2 && Math.random() < 0.6) {      // the Copycat bot keeps hopping faces
        const targets = others.filter(o => o.look !== p.look)
        if (targets.length) this.goals.set(p.id, { kind: 'copy', target: pickOne(targets).id })
        continue
      }
      if (!p.challengeUsed && r >= 2 && Math.random() < (p.isCopycat ? 0.25 : 0.5)) {
        // crew bots go after look-alikes first: one of them must be fake
        const dupes = others.filter(o => others.some(x => x.id !== o.id && x.look === o.look) || o.look === p.look)
        const pool = !p.isCopycat && dupes.length ? dupes : others
        this.goals.set(p.id, { kind: 'challenge', target: pickOne(pool).id })
        continue
      }
      // otherwise maybe visit a station. A crew bot can try any; the Copycat bot prefers the one
      // trait it knows, and only sometimes risks a station it would have to guess (staying away
      // from every station would look odd too)
      const open = STATIONS.filter(k => this.canActivity(p.id, k))
      const safe = open.filter(k => !p.isCopycat || p.known[ACTIVITIES[k].slot] !== null)
      const pool = safe.length && (!p.isCopycat || Math.random() < 0.85) ? safe : open
      if (pool.length && Math.random() < 0.55) this.goals.set(p.id, { kind: 'activity', station: pickOne(pool) })
    }
  }

  goalFor(id: number) { return this.paused ? undefined : this.goals.get(id) }

  /** the map says bot `id` is now standing next to its goal target */
  botAct(id: number) {
    const goal = this.goals.get(id)
    if (!goal || this.paused) return
    this.goals.delete(id)
    if (goal.kind === 'activity') {
      const p = this.state.players[id]
      if (!this.canActivity(id, goal.station)) return
      const choice = p.known[ACTIVITIES[goal.station].slot] ?? rand(8)    // the Copycat guesses
      this.resolveActivity(id, goal.station, choice, Math.random() < BOT_TIMING)
      return
    }
    if (goal.kind === 'copy') { this.copy(id, goal.target); return }
    const slot = rand(3)
    if (goal.target === YOU) {
      this.say(`A ${this.nameOf(id)} walks up to you with a question...`, 'alert')
      this.commit({ modal: { kind: 'answer', by: id, slot } })
      return
    }
    this.resolveChallenge(id, goal.target, slot, this.claimFor(goal.target, slot))
    this.say(`A ${this.nameOf(id)} challenged a ${this.nameOf(goal.target)}. The answer stays private.`)
    this.commit()
  }

  // ------------------------------------------------------------ meeting + vote
  /** the map has seated everyone; seat order = A, B, C, D */
  seatsReady(seats: number[]) {
    this.commit({ modal: { kind: 'meeting', seats, choice: undefined } })
  }

  pickVote(choice: number | null) {
    const m = this.state.modal
    if (m?.kind === 'meeting') this.commit({ modal: { ...m, choice } })
  }

  private botVote(p: Player): number | null {
    const others = this.state.players.filter(o => o.id !== p.id)
    if (p.isCopycat) {
      const twin = others.find(o => o.look === p.look)
      return twin ? twin.id : pickOne(others).id          // frame the look-alike if there is one
    }
    const bad = Object.entries(p.marks).find(([, m]) => m === 'mismatch')
    if (bad) return Number(bad[0])
    const trusted = (o: Player) => p.marks[o.id] === 'match'
    const dupes = others.filter(o => !trusted(o) && this.state.players.some(x => x.id !== o.id && x.look === o.look))
    if (dupes.length) return pickOne(dupes).id
    // a public miss at a station is a softer clue (it may just be bad timing)
    const missy = others.filter(o => !trusted(o) && this.state.misses[o.id] > 0 && Math.random() < 0.3)
      .sort((a, b) => this.state.misses[b.id] - this.state.misses[a.id])
    if (missy.length) return missy[0].id
    // bots don't always notice a glitch either
    const glitchy = others.filter(o => !trusted(o) && this.state.glitches[o.id] > 0 && Math.random() < 0.5)
      .sort((a, b) => this.state.glitches[b.id] - this.state.glitches[a.id])
    if (glitchy.length) return glitchy[0].id
    return Math.random() < 0.5 ? null : pickOne(others.filter(o => !trusted(o)))?.id ?? null
  }

  castVote() {
    const m = this.state.modal
    if (m?.kind !== 'meeting' || m.choice === undefined) return
    const votes: Record<number, number | null> = {}
    for (const p of this.state.players) votes[p.id] = p.id === YOU ? m.choice : this.botVote(p)
    const tally = new Map<number, number>()
    Object.values(votes).forEach(v => { if (v !== null) tally.set(v, (tally.get(v) ?? 0) + 1) })
    const top = Math.max(0, ...tally.values())
    const leaders = [...tally.entries()].filter(([, n]) => n === top).map(([id]) => id)
    const eliminated = top >= 2 && leaders.length === 1 ? leaders[0] : null
    const final = this.state.round >= ROUNDS
    this.state.votes = [...this.state.votes, { round: this.state.round, votes, eliminated }]
    this.say(eliminated === null ? 'The vote is split. Nobody is sent away.' : `The village sends away a ${this.nameOf(eliminated)}...`, 'alert')
    this.commit({ modal: { kind: 'tally', votes, eliminated, final } })
  }

  afterTally() {
    const m = this.state.modal
    if (m?.kind !== 'tally') return
    if (m.eliminated !== null) {
      const caught = this.state.players[m.eliminated].isCopycat
      this.finish(caught ? 'crew' : 'copycat', caught ? 'The Copycat was voted out.' : 'An innocent villager was voted out.')
    } else if (m.final) {
      this.finish('copycat', 'Six rounds passed and the Copycat was never caught.')
    } else this.nextRound()
  }

  private finish(winner: 'crew' | 'copycat', reason: string) {
    this.stopTimer()
    this.say(winner === 'crew' ? '🎉 The Crew win!' : '🐱 The Copycat wins!', 'alert')
    this.commit({ phase: 'over', winner, endReason: reason, modal: { kind: 'end' } })
  }
}
