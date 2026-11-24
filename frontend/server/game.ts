// One online Copycat match, run by the server (the browser only sees its own private view).
// The rules are the same as the bots mode (src/game/match.ts); this side adds real players:
//  - every player gets a filtered view: only their own role, traits and challenge results
//  - avatar ids are reshuffled after every blackout, so nobody can follow a Copy by id
//  - moves are checked against the same map the browser draws (generateVillage is seeded)
//  - a challenge waits for the other player to answer; a meeting waits for every ballot

import { generateVillage, MAP_W, MAP_H } from '../src/game/mapData'
import { HEROES } from '../src/game/characters'
import {
  SLOTS, VALUES, ROUNDS, MEETINGS, ROUND_SECONDS,
  type MatchState, type Modal, type Mark, type LogLine, type CopyEvent, type ChallengeEvent, type VoteEvent,
} from '../src/game/match'
import type { ServerMsg } from '../src/net/protocol'

const N = HEROES.length
const ANSWER_SECONDS = 20       // a challenged player has this long to answer (else it counts as wrong)
const VOTE_SECONDS = 60         // meeting ballot time; no ballot = skip
const TALLY_SECONDS = 25        // the count screen moves on by itself after this
const MOVE_GAP_MS = 90          // fastest allowed step rate (anti speed-hack)
const PLAZA = { x: 36, y: 22 }
const SEATS: [number, number][] = [[34, 20], [38, 20], [34, 25], [38, 25]]

const map = generateVillage()   // same seed as the browser, so walls match exactly

const rand = (n: number) => Math.floor(Math.random() * n)
function shuffle<T>(a: T[]) {
  for (let i = a.length - 1; i > 0; i--) { const j = rand(i + 1); [a[i], a[j]] = [a[j], a[i]] }
  return a
}

interface Seat {
  look: number
  isCopycat: boolean
  known: (number | null)[]
  marks: Record<number, Mark>      // keyed by REAL id
  challengeUsed: boolean
  x: number
  y: number
  modal: Modal | null              // ids inside are REAL ids
  ready: boolean
  vote: number | null | undefined  // undefined = not voted yet
  lastMove: number
}
interface Pending { by: number; target: number; slot: number; deadline: number }
type Line = LogLine & { to: number | null }   // to = null: everyone

export class Game {
  phase: MatchState['phase'] = 'intro'
  round = 1
  timeLeft: number
  faces: number[][]
  p: Seat[]
  perm: number[]                   // perm[real] = public id
  log: Line[] = []
  copies: CopyEvent[] = []
  challenges: ChallengeEvent[] = []
  votes: VoteEvent[] = []
  winner: 'crew' | 'copycat' | null = null
  endReason = ''
  pending: Pending[] = []
  tally: { votes: Record<number, number | null>; eliminated: number | null; final: boolean } | null = null
  deadline = 0                     // meeting / tally auto-advance time
  private logId = 0
  private timer: ReturnType<typeof setInterval>

  constructor(
    private send: (seat: number, msg: ServerMsg) => void,
    private room: string,
    private names: string[],
    private roundSeconds = ROUND_SECONDS,
  ) {
    this.timeLeft = roundSeconds
    // every player gets a random hero face; one random player is the Copycat
    const looks = shuffle([...HEROES.keys()])
    const copycat = rand(N)
    this.faces = HEROES.map(() => SLOTS.map(() => rand(8)))
    const spawns = shuffle([...map.spawns])
    this.p = looks.map((look, i) => ({
      look,
      isCopycat: i === copycat,
      known: i === copycat ? [null, null, null] : [...this.faces[look]],
      marks: {},
      challengeUsed: false,
      x: spawns[i].x, y: spawns[i].y,
      modal: { kind: 'intro', revealed: false },
      ready: false, vote: undefined, lastMove: 0,
    }))
    this.perm = shuffle([...HEROES.keys()])
    this.say('You arrive in the village. One of the four is wearing a stolen face.')
    this.timer = setInterval(() => this.tick(), 1000)
    this.broadcast()
  }

  stop() { clearInterval(this.timer) }

  // ---------------------------------------------------------------- ids + views
  private pub = (real: number) => this.perm[real]
  private real = (pub: number) => this.perm.indexOf(pub)
  private nameOf = (real: number) => HEROES[this.p[real].look].name

  private say(text: string, tone: LogLine['tone'] = 'info', to: number | null = null) {
    this.log = [...this.log, { id: ++this.logId, round: this.round, text, tone, to }].slice(-120)
  }

  private modalFor(m: Modal | null): Modal | null {
    if (!m) return null
    switch (m.kind) {
      case 'answer': return { ...m, by: this.pub(m.by) }
      case 'result': return { ...m, target: this.pub(m.target) }
      case 'meeting': return { ...m, seats: m.seats.map(this.pub) }
      case 'tally': {
        const votes: Record<number, number | null> = {}
        for (const [k, v] of Object.entries(m.votes)) votes[this.pub(Number(k))] = v === null ? null : this.pub(v)
        return { ...m, votes, eliminated: m.eliminated === null ? null : this.pub(m.eliminated) }
      }
      default: return m
    }
  }

  private waitText(v: number) {
    const ready = this.p.filter(s => s.ready).length
    if (this.phase === 'intro' && this.p[v].ready) return `Waiting for players... ${ready}/${N} ready`
    if (this.tally && this.p[v].ready) return `Waiting for the others... ${ready}/${N}`
    if (this.phase === 'meeting' && !this.tally && this.p[v].vote !== undefined) {
      return `Ballot sealed. Waiting for the others... ${this.p.filter(s => s.vote !== undefined).length}/${N} voted`
    }
    return null
  }

  /** what player `v` is allowed to see */
  view(v: number): MatchState {
    const over = this.phase === 'over'
    const inv = HEROES.map((_, j) => this.real(j))      // inv[public] = real
    const pubKeys = <T,>(rec: Record<number, T>) => Object.fromEntries(Object.entries(rec).map(([k, x]) => [this.pub(Number(k)), x]))
    return {
      me: this.pub(v),
      pos: inv.map(r => ({ x: this.p[r].x, y: this.p[r].y })),
      net: { room: this.room, names: over ? this.names : [], wait: this.waitText(v) },
      phase: this.phase,
      round: this.round,
      timeLeft: this.phase === 'meeting' ? Math.max(0, Math.ceil((this.deadline - Date.now()) / 1000)) : this.timeLeft,
      faces: over ? this.faces : [],
      players: inv.map((r, j) => ({
        id: j,
        look: this.p[r].look,
        isCopycat: r === v || over ? this.p[r].isCopycat : false,
        copyUsed: false,
        challengeUsed: r === v ? this.p[r].challengeUsed : false,
        known: r === v || over ? this.p[r].known : [null, null, null],
        marks: r === v ? pubKeys(this.p[r].marks) : {},
        done: [],                                    // activities: not online yet
      })),
      glitches: HEROES.map(() => 0),
      misses: HEROES.map(() => 0),
      reach: null,
      station: null,
      modal: this.modalFor(this.p[v].modal),
      log: this.log.filter(l => l.to === null || l.to === v).slice(-40).map(({ to: _to, ...l }) => l),
      copies: over ? this.copies : [],
      challenges: over ? this.challenges : [],
      votes: over ? this.votes : [],
      activities: [],
      winner: this.winner,
      endReason: this.endReason,
    }
  }

  broadcast() { for (let v = 0; v < N; v++) this.send(v, { t: 'view', view: this.view(v) }) }
  private event(ev: 'blackout' | 'glitch' | 'meeting' | 'sync', id?: number) {
    for (let v = 0; v < N; v++) this.send(v, { t: 'event', ev, id })
  }
  private error(v: number, text: string) { this.send(v, { t: 'error', text }) }

  // ---------------------------------------------------------------- grid
  private isFree(x: number, y: number, ignore: number) {
    if (x < 0 || y < 0 || x >= MAP_W || y >= MAP_H || map.solid[y][x]) return false
    return !this.p.some((s, i) => i !== ignore && s.x === x && s.y === y)
  }
  private canStep(r: number, dx: number, dy: number) {
    const { x, y } = this.p[r]
    if (!this.isFree(x + dx, y + dy, r)) return false
    if (dx && dy) return this.isFree(x + dx, y, r) || this.isFree(x, y + dy, r)
    return true
  }
  /** next to each other (one tile of slack for network lag) */
  private touching(a: number, b: number) {
    return Math.max(Math.abs(this.p[a].x - this.p[b].x), Math.abs(this.p[a].y - this.p[b].y)) <= 2
  }

  // ---------------------------------------------------------------- player messages
  ready(r: number) {
    if (this.phase === 'intro') {
      this.p[r].ready = true
      if (this.p.every(s => s.ready)) this.startPlay()
      else this.broadcast()
    } else if (this.tally) {
      this.p[r].ready = true
      if (this.p.every(s => s.ready)) this.afterTally()
      else this.broadcast()
    }
  }

  move(r: number, x: number, y: number) {
    const s = this.p[r], now = Date.now()
    const dx = x - s.x, dy = y - s.y
    const ok = this.phase === 'play' && !s.modal && now - s.lastMove >= MOVE_GAP_MS &&
      Math.abs(dx) <= 1 && Math.abs(dy) <= 1 && (dx || dy) && this.canStep(r, dx, dy)
    if (!ok) { this.send(r, { t: 'pos', id: this.pub(r), x: s.x, y: s.y }); return }   // put them back
    s.x = x; s.y = y; s.lastMove = now
    for (let v = 0; v < N; v++) if (v !== r) this.send(v, { t: 'pos', id: this.pub(r), x, y })
  }

  copy(r: number, targetPub: number) {
    const t = this.real(targetPub), s = this.p[r]
    if (this.phase !== 'play' || !s.isCopycat || s.modal || t < 0 || t === r) return
    if (!this.touching(r, t)) return this.error(r, 'Get closer to copy them.')
    if (this.p[t].look === s.look) return
    const slot = rand(3)
    s.look = this.p[t].look
    s.known = [null, null, null]
    s.known[slot] = this.faces[s.look][slot]
    this.copies.push({ round: this.round, by: r, target: t, look: s.look, slot })
    // results about the Copycat (changed face) and the copied face (now two of them) become useless
    for (const pl of this.p) { delete pl.marks[r]; delete pl.marks[t] }
    // lanterns out: everyone is scattered around the plaza and the public ids are reshuffled
    const spots: [number, number][] = []
    for (let y = PLAZA.y - 7; y <= PLAZA.y + 7; y++) for (let x = PLAZA.x - 7; x <= PLAZA.x + 7; x++) {
      if (x >= 0 && y >= 0 && x < MAP_W && y < MAP_H && !map.solid[y][x]) spots.push([x, y])
    }
    shuffle(spots)
    this.p.forEach((pl, i) => { pl.x = spots[i][0]; pl.y = spots[i][1] })
    this.perm = shuffle([...HEROES.keys()])
    this.say(`🕯 The lanterns go out... When they come back, there are TWO ${HEROES[s.look].name}s!`, 'alert')
    this.say(`You copied the ${HEROES[s.look].name} and learned its ${SLOTS[slot]}: ${VALUES[slot][s.known[slot]!]}.`, 'private', r)
    this.event('blackout')       // first, so the map fades out before the new positions arrive
    this.broadcast()
  }

  challenge(r: number, targetPub: number, slot: number) {
    const t = this.real(targetPub), s = this.p[r]
    if (this.phase !== 'play' || s.challengeUsed || s.modal || t < 0 || t === r || !(slot >= 0 && slot < 3)) return
    if (!this.touching(r, t)) return this.error(r, 'Get closer to challenge them.')
    if (this.p[t].modal) return this.error(r, 'They are busy right now. Try again in a moment.')
    s.challengeUsed = true
    s.modal = { kind: 'wait', text: `Waiting for the ${this.nameOf(t)} to answer...` }
    this.p[t].modal = { kind: 'answer', by: r, slot }
    this.pending.push({ by: r, target: t, slot, deadline: Date.now() + ANSWER_SECONDS * 1000 })
    this.say(`A ${this.nameOf(r)} walks up to you with a question...`, 'alert', t)
    this.broadcast()
  }

  answer(r: number, claim: number) {
    const pend = this.pending.find(x => x.target === r)
    if (pend && claim >= 0 && claim < 8) this.resolve(pend, claim)
  }

  private resolve(pend: Pending, claim: number) {
    this.pending = this.pending.filter(x => x !== pend)
    const { by, target, slot } = pend
    const match = claim >= 0 && claim === this.faces[this.p[target].look][slot]
    this.p[by].marks[target] = match ? 'match' : 'mismatch'
    this.challenges.push({ round: this.round, by, target, slot, claim: Math.max(claim, 0), match })
    this.p[by].modal = { kind: 'result', target, slot, claim, match }
    this.p[target].modal = null
    const said = claim < 0 ? 'nothing (too slow)' : VALUES[slot][claim]
    this.say(`You challenged a ${this.nameOf(target)}: "${SLOTS[slot]}?" They said ${said} → ${match ? 'MATCH ✓' : 'MISMATCH ✗'} (only you know).`, 'private', by)
    this.say(claim < 0 ? 'You did not answer in time. It counts as a mismatch.' : `You answered "${VALUES[slot][claim]}". Only the challenger knows if it matched.`, 'private', target)
    this.say(`A ${this.nameOf(by)} challenged a ${this.nameOf(target)}. The answer stays private.`)
    this.broadcast()
  }

  close(r: number) {
    if (this.p[r].modal?.kind === 'result') { this.p[r].modal = null; this.broadcast() }
  }

  vote(r: number, choicePub: number | null) {
    const s = this.p[r]
    if (this.phase !== 'meeting' || this.tally || s.vote !== undefined) return
    const choice = choicePub === null ? null : this.real(choicePub)
    if (choice === r || (choice !== null && choice < 0)) return
    s.vote = choice
    s.modal = { kind: 'wait', text: 'Ballot sealed.' }
    if (this.p.every(x => x.vote !== undefined)) this.doTally()
    else this.broadcast()
  }

  // ---------------------------------------------------------------- flow
  private startPlay() {
    this.phase = 'play'
    this.p.forEach(s => { s.modal = null; s.ready = false })
    this.say('Round 1 begins. Walk around, get close, and find out who is fake.')
    this.broadcast()
  }

  private tick() {
    const now = Date.now()
    for (const pend of [...this.pending]) if (now >= pend.deadline) this.resolve(pend, -1)
    if (this.phase === 'play') {
      if (this.pending.length) return            // the clock waits while someone is answering
      this.timeLeft--
      if (this.timeLeft <= 0) this.endRound()
      else this.broadcast()
    } else if (this.phase === 'meeting') {
      if (!this.tally && now >= this.deadline) {
        this.p.forEach(s => { if (s.vote === undefined) s.vote = null })   // no ballot = skip
        this.doTally()
      } else if (this.tally && now >= this.deadline) this.afterTally()
      else this.broadcast()
    }
  }

  private endRound() {
    // the Copycat's stolen face may flicker (50%), shown on its avatar only - the log names nobody
    if (Math.random() < 0.5) {
      const cc = this.p.findIndex(s => s.isCopycat)
      this.say('⚡ Someone just glitched! Did you see who?', 'alert')
      for (let v = 0; v < N; v++) this.send(v, { t: 'event', ev: 'glitch', id: this.pub(cc) })
    }
    if (MEETINGS.includes(this.round)) this.startMeeting()
    else this.nextRound()
  }

  private startMeeting() {
    this.phase = 'meeting'
    this.timeLeft = 0
    // seats around the well, left -> right on screen = A, B, C, D
    const sx = (x: number, y: number) => x - y
    const seats = [...SEATS].sort((a, b) => sx(...a) - sx(...b))
    const order = [...this.p.keys()].sort((a, b) => sx(this.p[a].x, this.p[a].y) - sx(this.p[b].x, this.p[b].y))
    order.forEach((r, i) => { this.p[r].x = seats[i][0]; this.p[r].y = seats[i][1] })
    this.p.forEach(s => { s.modal = { kind: 'meeting', seats: order, choice: undefined }; s.vote = undefined; s.ready = false })
    this.deadline = Date.now() + VOTE_SECONDS * 1000
    this.say(`Round ${this.round} is over. The lantern bell rings: town meeting at the well!`, 'alert')
    this.broadcast()
    this.event('meeting')        // after the view, so the map knows the seats
  }

  private doTally() {
    const votes: Record<number, number | null> = {}
    this.p.forEach((s, i) => { votes[i] = s.vote ?? null })
    const count = new Map<number, number>()
    Object.values(votes).forEach(v => { if (v !== null) count.set(v, (count.get(v) ?? 0) + 1) })
    const top = Math.max(0, ...count.values())
    const leaders = [...count.entries()].filter(([, n]) => n === top).map(([id]) => id)
    const eliminated = top >= 2 && leaders.length === 1 ? leaders[0] : null
    const final = this.round >= ROUNDS
    this.votes.push({ round: this.round, votes, eliminated })
    this.tally = { votes, eliminated, final }
    this.p.forEach(s => { s.modal = { kind: 'tally', ...this.tally! }; s.ready = false })
    this.deadline = Date.now() + TALLY_SECONDS * 1000
    this.say(eliminated === null ? 'The vote is split. Nobody is sent away.' : `The village sends away a ${this.nameOf(eliminated)}...`, 'alert')
    this.broadcast()
  }

  private afterTally() {
    const t = this.tally!
    this.tally = null
    if (t.eliminated !== null) {
      const caught = this.p[t.eliminated].isCopycat
      this.finish(caught ? 'crew' : 'copycat', caught ? 'The Copycat was voted out.' : 'An innocent villager was voted out.')
    } else if (t.final) this.finish('copycat', 'Six rounds passed and the Copycat was never caught.')
    else this.nextRound()
  }

  private nextRound() {
    this.round++
    this.phase = 'play'
    this.timeLeft = this.roundSeconds
    this.p.forEach(s => { if (s.modal?.kind !== 'result') s.modal = null; s.ready = false })
    this.say(`Round ${this.round} begins.`)
    this.broadcast()
  }

  private finish(winner: 'crew' | 'copycat', reason: string) {
    this.stop()
    this.phase = 'over'
    this.winner = winner
    this.endReason = reason
    this.perm = [...HEROES.keys()]                  // reveal: public ids = real seats again
    this.p.forEach(s => { s.modal = { kind: 'end' } })
    this.say(winner === 'crew' ? '🎉 The Crew win!' : '🐱 The Copycat wins!', 'alert')
    this.broadcast()
    this.event('sync')
  }
}
