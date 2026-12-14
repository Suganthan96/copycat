// Three bot players for an online room, so one person can play a real onchain game.
//
//   npm run bots -- ABCD                      # ABCD = the room ID you created in the browser
//   RELAY_URL=wss://….onrender.com/ws npm run bots -- ABCD   # when you play on a hosted site
//
// Each bot is a full player: its own game wallet, its own seat, its own encrypted round bundle and sealed
// ballot, through the same ChainMatch the browser uses. Bots only see what a player sees: their own
// decrypted secrets and the public results. Nobody (not even this script) learns who the Copycat is
// until the end.
//
// The bots' wallet keys are derived from a passphrase you type each time (hidden). They are never written
// anywhere: the same passphrase gives the same three wallets, so their Sepolia ETH carries over.

import { createInterface } from 'node:readline'
import { formatEther, keccak256, parseEther, toBytes, type Hex } from 'viem'
import { node } from '@zama-fhe/sdk/node'
import { ChainMatch } from '../src/chain/ChainMatch'
import { CHIP, roomCode, roomIdOf } from '../src/chain/config'
import { Phase, Player, errText, getRoom, sleep } from '../src/chain/player'
import { HEROES } from '../src/game/characters'
import { generateVillage, MAP_H, MAP_W, type StationKind } from '../src/game/mapData'
import { STATIONS } from '../src/game/match'
import { Relay } from '../src/net/relay'

const NAMES = ['Ava (bot)', 'Kai (bot)', 'Milo (bot)']
const MIN_BALANCE = parseEther('0.006')
const STEP_MS = 300                     // walking pace, a bit slower than a person holding a key (190 ms)
const map = generateVillage()

// ---------------------------------------------------------------- setup
/** reads a line without showing it (raw mode); falls back to a plain prompt when stdin isn't a terminal */
function askHidden(question: string): Promise<string> {
  const stdin = process.stdin
  process.stdout.write(question)
  if (!stdin.isTTY) return new Promise(r => createInterface({ input: stdin }).once('line', l => r(l.trim())))
  return new Promise(resolve => {
    let typed = ''
    stdin.setRawMode(true)
    stdin.resume()
    stdin.setEncoding('utf8')
    const onData = (chunk: string) => {
      for (const ch of chunk) {
        if (ch === '\r' || ch === '\n') {
          stdin.setRawMode(false); stdin.pause(); stdin.off('data', onData)
          process.stdout.write('\n')
          return resolve(typed.trim())
        }
        if (ch === '\u0003') { process.stdout.write('\n'); process.exit(130) }     // Ctrl+C
        if (ch === '\u007f' || ch === '\b') typed = typed.slice(0, -1)
        else typed += ch
      }
    }
    stdin.on('data', onData)
  })
}

/** a room always has 4 seat slots; empty ones hold the zero address */
const taken = (r: { players: readonly string[] }) => r.players.filter(a => !/^0x0{40}$/i.test(a)).length

const botKey = (pass: string, i: number) => keccak256(toBytes(`copycat-bot\n${pass}\n${i}`)) as Hex

async function main() {
  const code = (process.argv[2] ?? '').toUpperCase()
  const id = roomIdOf(code)
  if (id === null) { console.log('Usage: npm run bots -- ABCD   (the 4-letter room ID from the browser)'); process.exit(1) }
  const relayUrl = process.env.RELAY_URL ?? 'ws://localhost:8787/ws'

  let room = await getRoom(id)
  if (room.phase === Phase.None) { console.log(`Room ${code} doesn't exist. Create it in the browser first.`); process.exit(1) }

  const pass = process.env.BOT_PASSPHRASE ?? await askHidden('Bot passphrase (hidden; the same words give the same bot wallets): ')
  if (pass.length < 6) { console.log('Use at least 6 characters.'); process.exit(1) }
  const players = [1, 2, 3].map(i => new Player(botKey(pass, i), node({ timeout: 5 * 60_000 })))

  // 1. money for gas
  for (;;) {
    const bal = await Promise.all(players.map(p => p.balance()))
    players.forEach((p, i) => console.log(`  ${NAMES[i].padEnd(11)} ${p.address}  ${formatEther(bal[i]).slice(0, 7)} ETH`))
    if (bal.every(b => b >= MIN_BALANCE)) break
    console.log('\nSend about 0.02 Sepolia ETH to each bot address above that has less than 0.006. Checking again in 20 s...\n')
    await sleep(20_000)
  }

  // 2. seats
  console.log(`\nRoom ${roomCode(id)}: ${taken(room)}/4 seated, stake ${room.stake / CHIP} chips`)
  for (const [i, p] of players.entries()) {
    if (room.players.some(a => a.toLowerCase() === p.address.toLowerCase())) continue
    if (room.phase !== Phase.Lobby) { console.log('The game already started without the bots.'); process.exit(1) }
    if (taken(room) >= 4) { console.log('The room is full.'); process.exit(1) }
    if (room.stake > 0n) { console.log(`  ${NAMES[i]}: getting ${room.stake / CHIP} free test chips...`); await p.getChips(room.stake) }
    console.log(`  ${NAMES[i]}: joining...`)
    await p.join(id)
    room = await getRoom(id)
  }
  const relays = players.map((p, i) => new Relay(p, String(id), NAMES[i], relayUrl))
  console.log(`\nAll three bots are seated. Movement relay: ${relayUrl}`)
  console.log('Start the game in your browser (host: START). Waiting...')

  // 3. the game
  while ((room = await getRoom(id)).phase === Phase.Lobby) await sleep(3000)
  console.log('The game started. Decrypting each bot\'s role (only the bot itself can read it)...')
  const bots = await Promise.all(players.map(async (p, i) => {
    const seat = room.players.findIndex(a => a.toLowerCase() === p.address.toLowerCase())
    const match = await ChainMatch.enter(p, relays[i], id, seat)
    return new Bot(NAMES[i], match)
  }))
  bots.forEach(b => b.start())
  await Promise.all(bots.map(b => b.done))
  console.log('\nGame over. The bots stop here; their wallets keep what is left for next time.')
  process.exit(0)
}

// ---------------------------------------------------------------- walking
const walkable = (x: number, y: number) => x >= 0 && y >= 0 && x < MAP_W && y < MAP_H && !map.solid[y][x]
const near = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)) <= 1

/** shortest walk (8 directions) to any tile where `goal` holds; [] if already there or unreachable */
function path(from: { x: number; y: number }, goal: (x: number, y: number) => boolean, blocked: Set<string>) {
  const key = (x: number, y: number) => `${x},${y}`
  const prev = new Map<string, string | null>([[key(from.x, from.y), null]])
  const q = [from]
  for (let i = 0; i < q.length && i < 6000; i++) {
    const c = q[i]
    if (goal(c.x, c.y)) {
      const out: { x: number; y: number }[] = []
      for (let k: string | null = key(c.x, c.y); k && prev.get(k) !== null; k = prev.get(k)!) { const [x, y] = k.split(',').map(Number); out.unshift({ x, y }) }
      return out
    }
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const x = c.x + dx, y = c.y + dy, k = key(x, y)
      if ((dx || dy) && walkable(x, y) && !prev.has(k) && !blocked.has(k)) { prev.set(k, key(c.x, c.y)); q.push({ x, y }) }
    }
  }
  return []
}

// ---------------------------------------------------------------- a bot's head
type Goal = { kind: 'station'; station: StationKind } | { kind: 'copy' | 'challenge'; target: number } | { kind: 'wander'; x: number; y: number }

class Bot {
  done: Promise<void>
  private finish = () => {}
  private plannedRound = 0
  private goals: Goal[] = []
  private sealedRound = 0
  private votedRound = 0
  private tallySeen = ''
  private lastStep = 0
  private restUntil = 0

  /** an open tile around the village, not on top of anyone */
  private wanderSpot(): Goal {
    const st = this.st
    for (let i = 0; i < 60; i++) {
      const c = map.spawns[0], x = c.x + rand(-11, 11), y = c.y + rand(-9, 9)
      if (!walkable(x, y)) continue
      if (st.pos.some((p, k) => k !== st.me && Math.max(Math.abs(p.x - x), Math.abs(p.y - y)) < 4)) continue
      if (path(st.pos[st.me], (px, py) => px === x && py === y, new Set()).length > 25) continue
      return { kind: 'wander', x, y }
    }
    const s = pick(map.spawns)
    return { kind: 'wander', x: s.x, y: s.y }
  }

  constructor(readonly name: string, readonly m: ChainMatch) {
    this.done = new Promise(r => { this.finish = r })
    const me = m.state.players[m.state.me]
    this.log(`I'm ${me.isCopycat ? 'the COPYCAT' : 'Crew'}, wearing the ${HEROES[me.look].name}.`)
  }
  private log(text: string) { console.log(`[${this.name}] ${text}`) }
  start() { const t = setInterval(() => { try { this.tick() } catch (e) { this.log(`oops: ${errText(e)}`) } }, 200); void this.done.then(() => clearInterval(t)) }

  private get st() { return this.m.state }
  private get me() { return this.st.players[this.st.me] }

  private tick() {
    const st = this.st, m = this.m
    if (st.phase === 'over') {
      if (st.modal?.kind === 'tally') m.afterTally()
      this.log(st.winner === 'crew' ? 'The Crew won.' : st.winner === 'copycat' ? 'The Copycat won.' : 'The game was cancelled.')
      return this.finish()
    }
    const modal = st.modal
    if (modal) return this.onModal(modal)
    if (st.phase !== 'play') return
    if (this.plannedRound !== st.round) this.plan()
    // sealed: nothing more counts this round, so just stroll around the plaza
    if (st.net?.chain.sealed) {
      this.goals = this.goals.filter(g => g.kind === 'wander')
      if (!this.goals.length) this.goals.push(this.wanderSpot())
    }
    this.work()
  }

  private onModal(modal: NonNullable<ChainMatch['state']['modal']>) {
    const m = this.m
    switch (modal.kind) {
      case 'intro': m.begin(); break
      case 'result': this.log(`My challenge: ${modal.match ? 'MATCH' : 'MISMATCH'}.`); m.closeModal(); break
      case 'activity': if (modal.result) m.closeModal(); break
      case 'ask': m.challengeSlot(Math.floor(Math.random() * 3)); break
      case 'tally': {
        const k = `${this.st.round}-${modal.counts?.join()}`
        if (this.tallySeen !== k) { this.tallySeen = k; setTimeout(() => m.afterTally(), 4000) }
        break
      }
      case 'meeting':
        if (this.votedRound === this.st.round) break
        this.votedRound = this.st.round
        m.pickVote(this.voteFor())
        setTimeout(() => { void m.castVote() }, 2500 + Math.random() * 4000)
        break
    }
  }

  // ---------------------------------------------------------------- what to do this round
  private plan() {
    const st = this.st, me = this.me, round = st.round
    this.plannedRound = round
    this.goals = []
    const others = st.players.filter(p => p.id !== me.id)
    const allowed = STATIONS.filter(k => me.lastStation !== k)
    if (me.isCopycat) {
      const copied = (st.net?.chain.copyLog.length ?? 0) > 0
      const strangers = others.filter(p => p.look !== me.look)
      if (strangers.length && round !== 3 && round !== 6 && ((!copied && round <= 2 && Math.random() < 0.75) || (round === 5 && Math.random() < 0.5))) {
        this.goals.push({ kind: 'copy', target: pick(strangers).id })
      }
      // only prove a trait it actually knows
      const safe = allowed.filter(k => me.known[STATIONS.indexOf(k)] !== null)
      if (safe.length && Math.random() < 0.8) this.goals.push({ kind: 'station', station: pick(safe) })
      else if (Math.random() < 0.15) this.goals.push({ kind: 'station', station: pick(allowed) })
    } else {
      if (Math.random() < 0.75) this.goals.push({ kind: 'station', station: pick(allowed) })
      if (!me.challengeUsed && Math.random() < 0.55) {
        const twins = others.filter(p => others.some(q => q !== p && q.look === p.look) || p.look === me.look)
        this.goals.push({ kind: 'challenge', target: pick(twins.length ? twins : others).id })
      }
    }
    this.goals.sort(() => Math.random() - 0.5)
    this.goals.push(this.wanderSpot())
    this.log(`Round ${round}: ${this.goals.map(g => (g.kind === 'station' ? g.station : g.kind)).join(', ')}`)
  }

  private work() {
    const st = this.st, m = this.m
    const goal = this.goals[0]
    const at = st.pos[st.me]
    // the round's work is done (or time is short): seal the bundle so the round can end early
    if (!st.net?.chain.sealed && (!goal || goal.kind === 'wander' && this.sealedRound !== st.round && st.timeLeft < 75)) {
      if (this.sealedRound !== st.round) { this.sealedRound = st.round; this.log('Sealing my round.'); void m.seal() }
      if (!goal) return
    }
    if (goal.kind === 'station') {
      const s = map.stations.find(x => x.kind === goal.station)!
      if (near(at, s)) {
        m.setStation(goal.station)
        if (m.canActivity(st.me, goal.station)) {
          m.startActivity()
          const k = STATIONS.indexOf(goal.station)
          const answer = this.me.known[k] ?? st.net!.chain.bluff[k]
          setTimeout(() => m.finishActivity(answer, Math.random() < 0.88), 1500)
        }
        m.setStation(null)
        this.goals.shift()
        return
      }
      return this.walk(x => near({ x: x.x, y: x.y }, s))
    }
    if (goal.kind === 'copy' || goal.kind === 'challenge') {
      const t = st.pos[goal.target]
      const ok = goal.kind === 'copy' ? m.canCopy(st.me, goal.target) : m.canChallenge(st.me, goal.target)
      if (!ok && !near(at, t)) { if (goal.kind === 'copy' ? !this.me.isCopycat : this.me.challengeUsed) this.goals.shift() }
      if (near(at, t)) {
        m.setReach(goal.target)
        if (goal.kind === 'copy') { m.youCopy(); this.log(`Copying the ${HEROES[st.players[goal.target].look].name}.`) }
        else { m.askChallenge(); this.log(`Challenging the ${HEROES[st.players[goal.target].look].name}.`) }
        m.setReach(null)
        this.goals.shift()
        return
      }
      return this.walk(x => near(x, st.pos[goal.target]))
    }
    if (goal.kind !== 'wander') return
    const spot = { x: goal.x, y: goal.y }
    if (near(at, spot)) { this.goals.shift(); this.restUntil = Date.now() + 1500 + Math.random() * 3500; return }
    if (Date.now() < this.restUntil) return
    this.walk(x => near(x, spot))
  }

  private walk(goal: (p: { x: number; y: number }) => boolean) {
    if (Date.now() - this.lastStep < STEP_MS) return
    const st = this.st, at = st.pos[st.me]
    const others = new Set(st.pos.filter((_, i) => i !== st.me).map(p => `${p.x},${p.y}`))
    const next = path(at, (x, y) => goal({ x, y }), others)[0]
    if (!next) { this.goals.shift(); return }       // can't get there: try the next thing
    this.lastStep = Date.now()
    this.m.moved(next.x, next.y)
  }

  // ---------------------------------------------------------------- the vote
  private voteFor(): number | null {
    const st = this.st, me = this.me
    const others = st.players.filter(p => p.id !== me.id)
    const final = st.round >= 6
    if (me.isCopycat) {
      const twin = others.find(p => p.look === me.look)          // the real owner of my face
      return (twin ?? pick(others)).id
    }
    const score = (p: (typeof others)[number]) =>
      (me.marks[p.id] === 'mismatch' ? 5 : 0) - (me.marks[p.id] === 'match' ? 5 : 0) +
      st.misses[p.id] * 2 + st.glitches[p.look] + (others.some(q => q !== p && q.look === p.look) || p.look === me.look ? 1 : 0)
    const best = others.reduce((a, b) => (score(b) > score(a) ? b : a))
    if (score(best) <= 0) return final ? pick(others.filter(p => me.marks[p.id] !== 'match').concat(others).slice(0, 3)).id : null
    return best.id
  }
}

const pick = <T,>(xs: T[]) => xs[Math.floor(Math.random() * xs.length)]
const rand = (a: number, b: number) => a + Math.floor(Math.random() * (b - a + 1))

main().catch(e => { console.error('\nThe bots stopped:', errText(e)); process.exit(1) })
