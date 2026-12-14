import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { createGame } from '../game/createGame'
import { HEROES } from '../game/characters'
import { Match, ROUNDS, SLOTS, VALUES, type MatchLike, type MatchState } from '../game/match'
import { ACTIVITIES, SWEEP_MS, TIMING_ZONE } from '../game/activities'
import type { StationKind } from '../game/mapData'
import { isMuted, onMuteChange, play, setMuted } from '../game/sound'
import { useGameSounds } from '../game/useGameSounds'
import { ArrowIcon } from '../landing/ui'

// The game page: the isometric village (Phaser) + the match HUD and screens (React).
/** playing with bots, in this browser */
export default function Game({ onExit }: { onExit: () => void }) {
  // ?play&fast = 10-second rounds (demos / testing)
  const [match] = useState(() => new Match(new URLSearchParams(window.location.search).has('fast') ? 10 : undefined))
  return <GameView match={match} onExit={onExit} />
}

/** the map + screens for any match (bots here, or onchain) */
export function GameView({ match, onExit, children }: { match: MatchLike; onExit: () => void; children?: ReactNode }) {
  const mount = useRef<HTMLDivElement>(null)
  const st = useSyncExternalStore(match.subscribe, match.getSnapshot)
  useGameSounds(match, st)

  useEffect(() => {
    if (!mount.current) return
    const game = createGame(mount.current, match)
    if (import.meta.env.DEV) Object.assign(window, { __match: match, __game: game })   // for debugging in the console
    return () => { game.destroy(true); match.dispose() }
  }, [match])

  return (
    // every button clicks; the moves themselves have their own sounds (useGameSounds)
    <div className="relative h-full w-full overflow-hidden bg-night text-cream" onClickCapture={e => { if ((e.target as HTMLElement).closest('button')) play('click', 0.45) }}>
      <div ref={mount} className="absolute inset-0" />
      <TopBar st={st} onExit={onExit} />
      {st.phase !== 'intro' && <RoleCard st={st} />}
      {st.phase !== 'intro' && <EventLog st={st} />}
      {st.phase === 'play' && !st.modal && <ActionBar st={st} match={match} />}
      <Screens st={st} match={match} />
      {children}
    </div>
  )
}

// ------------------------------------------------------------------ small pieces
const look = (id: number) => HEROES[id]
const Dot = ({ id }: { id: number }) => <span className="inline-block h-3 w-3 shrink-0 rounded-full border border-night" style={{ background: look(id).css }} />
const Face = ({ id }: { id: number }) => <span className="inline-flex items-center gap-1.5"><Dot id={id} />{look(id).name}</span>
const panel = 'rounded border-2 border-cream/30 bg-night/85 backdrop-blur-sm'
// in-game buttons share the landing page's .cc-btn look (inset glow, hover lift, press; see index.css)
const btn = 'cc-btn cc-btn--game border-2 font-pixel text-[10px] leading-4 disabled:pointer-events-none disabled:opacity-35'
const btnMain = `${btn} cc-btn--primary border-lantern bg-lantern text-night hover:bg-amber-400`
const btnGhost = `${btn} cc-btn--secondary border-cream/40 bg-night/40 text-cream hover:border-lantern hover:text-lantern`
const btnCopy = `${btn} cc-btn--copy border-purple-300 bg-purple-300 text-night hover:bg-purple-200`
/** a full-width call to action, with the landing page's arrow box */
const btnBig = `${btnMain} cc-btn--big w-full`

function TopBar({ st, onExit }: { st: MatchState; onExit: () => void }) {
  const mm = `${Math.floor(st.timeLeft / 60)}:${String(st.timeLeft % 60).padStart(2, '0')}`
  // after a copy two avatars share a face; say so for as long as it lasts
  const twin = st.players.map(p => p.look).find((l, i, all) => all.indexOf(l) !== i)
  return (
    <div className="pointer-events-none absolute inset-x-0 top-0 flex items-start justify-between gap-2 p-3">
      <div className={`${panel} flex items-center gap-2 border-lantern py-1 pl-2 pr-3 font-pixel text-xs text-lantern`}>
        <img src="/brand/logo-mark.svg" alt="" width={32} height={28} style={{ width: 32, height: 28 }} className="shrink-0" draggable={false} />
        COPYCAT
      </div>
      <div className={`${panel} px-3 py-2 font-pixel text-xs`}>
        ROUND {st.round} / {ROUNDS}
        {st.phase === 'play' && <span className={st.timeLeft <= 10 ? 'ml-3 text-red-400' : 'ml-3 text-cipher'}>⏱ {mm}</span>}
        {st.phase === 'meeting' && <span className="ml-3 text-lantern">MEETING{st.net && st.timeLeft > 0 ? ` ⏱ ${mm}` : ''}</span>}
        {twin !== undefined && <div className="mt-1.5 text-center text-[10px] text-purple-300">⚠ TWO {HEROES[twin].name.toUpperCase()}S: ONE IS FAKE</div>}
      </div>
      <div className="flex gap-2">
        <MuteButton />
        <button onClick={onExit} className={`pointer-events-auto ${btnGhost}`}>EXIT</button>
      </div>
    </div>
  )
}

/** sound on / off (also the M key); remembered in this browser */
function MuteButton() {
  const muted = useSyncExternalStore(onMuteChange, isMuted)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'm' || e.key === 'M') setMuted(!isMuted()) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  return (
    <button
      onClick={() => setMuted(!muted)}
      aria-label={muted ? 'Turn sound on (M)' : 'Turn sound off (M)'}
      title={muted ? 'Sound off (M)' : 'Sound on (M)'}
      className={`pointer-events-auto ${panel} px-3 py-2 font-pixel text-xs hover:border-lantern hover:text-lantern ${muted ? 'text-cream/50' : ''}`}
    >
      {muted ? '🔇' : '🔊'}
    </button>
  )
}

function RoleCard({ st }: { st: MatchState }) {
  const me = st.players[st.me]
  const key = 'inline-flex h-6 min-w-6 items-center justify-center rounded border border-cream/40 px-1 font-pixel text-[9px]'
  return (
    <div className={`pointer-events-none absolute left-3 top-16 w-52 ${panel} px-3 py-2.5 text-xl leading-7`}>
      <div className={`font-pixel text-[11px] leading-5 ${me.isCopycat ? 'text-purple-300' : 'text-cipher'}`}>
        {me.isCopycat ? '🐱 COPYCAT' : '🛡 CREW'}
      </div>
      <div className="mt-1"><Face id={me.look} /></div>
      <div className="mt-1 border-t border-cream/15 pt-1">
        {SLOTS.map((s, i) => (
          <div key={s} className="flex justify-between gap-2">
            <span className="text-cream/60">{s}</span>
            <span className={me.known[i] === null ? 'text-cream/40' : 'text-lantern'}>{me.known[i] === null ? '🔒 ?' : VALUES[i][me.known[i]!]}</span>
          </div>
        ))}
      </div>
      <div className="mt-1 space-y-1 border-t border-cream/15 pt-2">
        {me.isCopycat && <div className="flex items-center gap-2"><span className={key}>E</span><span className="text-purple-300">{st.net ? 'Copy: once a round' : 'Copy'}</span></div>}
        <div className="flex items-center gap-2"><span className={key}>C</span>{me.challengeUsed ? <span className="text-cream/40">Challenge used</span> : <span className="text-cipher">Challenge ready</span>}</div>
      </div>
    </div>
  )
}

function EventLog({ st }: { st: MatchState }) {
  const lines = st.log.slice(-4)
  return (
    <div className={`pointer-events-none absolute right-3 top-16 hidden w-72 ${panel} px-3 py-2.5 text-lg leading-6 md:block`}>
      <div className="mb-1 font-pixel text-[10px] text-cream/60">VILLAGE LOG</div>
      {lines.map(l => (
        <div key={l.id} className={`mt-1 ${l.tone === 'private' ? 'text-cipher' : l.tone === 'alert' ? 'text-lantern' : 'text-cream/85'}`}>
          {l.tone === 'private' && '🔒 '}{l.text}
        </div>
      ))}
    </div>
  )
}

function ActionBar({ st, match }: { st: MatchState; match: MatchLike }) {
  const me = st.players[st.me]
  const t = st.reach
  return (
    <div className={`pointer-events-none absolute inset-x-0 bottom-3 flex justify-center px-3 ${st.net ? 'sm:pl-[17.5rem] md:pr-44' : ''}`}>
      <div className={`pointer-events-auto flex flex-wrap items-center justify-center gap-3 ${panel} px-3 py-1.5 text-xl`}>
        {t === null
          ? st.station
            ? <span>At the <b className="text-lantern">{ACTIVITIES[st.station].name.toLowerCase()}</b></span>
            : <span className="text-cream/70">Walk up to someone or a station</span>
          : <span>Next to: <Face id={st.players[t].look} /></span>}
        {st.station && (
          <button className={btnMain} disabled={!match.canActivity(st.me, st.station)} onClick={() => match.startActivity()}>
            {match.canActivity(st.me, st.station) ? `${ACTIVITIES[st.station].verb} (F)` : st.net?.chain.sealed ? 'ROUND SEALED' : me.done.length ? 'ONE STATION PER ROUND' : me.lastStation === st.station ? 'NOT TWICE IN A ROW' : 'DONE THIS ROUND'}
          </button>
        )}
        {me.isCopycat && (
          <button className={btnCopy} disabled={!match.canCopy(st.me, t)} onClick={() => match.youCopy()}>
            {st.net && (st.round === 3 || st.round === 6) ? 'NO COPY BEFORE A MEETING' : 'COPY (E)'}
          </button>
        )}
        <button className={btnMain} disabled={!match.canChallenge(st.me, t)} onClick={() => match.askChallenge()}>
          CHALLENGE (C)
        </button>
        <span className="text-cream/45">WASD to move</span>
      </div>
    </div>
  )
}

/** the same gold letter that floats over each hero's seat at the well */
function SeatTag({ letter }: { letter: string }) {
  return <b className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded border-2 border-lantern bg-lantern/20 font-pixel text-sm text-lantern">{letter}</b>
}

function Modal({ children, wide }: { children: ReactNode; wide?: boolean }) {
  return (
    <div className="absolute inset-0 z-10 flex items-center justify-center bg-night/60 p-4">
      <div className={`max-h-full w-full overflow-y-auto ${wide ? 'max-w-2xl' : 'max-w-md'} rounded border-4 border-lantern bg-night p-5 text-lg leading-6 shadow-2xl`}>
        {children}
      </div>
    </div>
  )
}
const Title = ({ children, tone = 'text-lantern' }: { children: ReactNode; tone?: string }) =>
  <h2 className={`mb-3 font-pixel text-sm leading-6 ${tone}`}>{children}</h2>

// ------------------------------------------------------------------ screens
function Screens({ st, match }: { st: MatchState; match: MatchLike }) {
  const m = st.modal
  if (!m) return null
  const me = st.players[st.me]

  switch (m.kind) {
    case 'intro':
      return (
        <Modal>
          <Title>THE DEAL</Title>
          <p>Four villagers. One is the <b className="text-purple-300">Copycat</b>, wearing a stolen face.</p>
          {!m.revealed && <p className="mt-2 text-cream/70">Your role is sealed. Only you can open it.</p>}
          {!m.revealed ? (
            <button className={`${btnBig} mt-4`} onClick={() => match.revealRole()}>🔒 DECRYPT MY ROLE<ArrowIcon /></button>
          ) : (
            <>
              <div className={`mt-4 rounded border-2 p-4 ${me.isCopycat ? 'border-purple-300' : 'border-cipher'}`}>
                <div className="text-center">
                  <div className={`font-pixel text-base ${me.isCopycat ? 'text-purple-300' : 'text-cipher'}`}>{me.isCopycat ? 'COPYCAT' : 'CREW'}</div>
                  <div className="mt-1">You look like the <Face id={me.look} />.</div>
                </div>
                {!me.isCopycat && (
                  <div className="mt-3 flex flex-wrap justify-center gap-2">
                    {SLOTS.map((s, i) => <span key={s} className="rounded border border-lantern/50 px-2 text-lantern">{s}: {VALUES[i][me.known[i]!]}</span>)}
                  </div>
                )}
                <p className="mt-3 text-center text-cream/60">{me.isCopycat ? "This face is stolen: you don't know its traits." : 'Your secret traits. Only you know them.'}</p>
                <ul className="mt-3 space-y-1.5 text-cream/85">
                  {(me.isCopycat ? [
                    ['E', 'Copy a face and learn one of its traits'],
                    ['F', 'Stations: prove a trait in public. You only know what you copied'],
                    ['!', 'Your face may flicker at the end of a round'],
                  ] : [
                    ['C', 'Challenge someone on a trait'],
                    ['F', 'Prove a trait at a station. A HIT wins your challenge back'],
                    ['🗳', 'Vote the fake out after rounds 3 and 6'],
                  ]).map(([k, t]) => (
                    <li key={k} className="flex items-start gap-2"><span className="mt-0.5 inline-flex h-6 min-w-6 shrink-0 items-center justify-center rounded border border-cream/40 px-1 text-sm">{k}</span><span>{t}</span></li>
                  ))}
                </ul>
                <p className="mt-2 text-sm text-cream/50">One station per round, never the same one twice in a row.</p>
                <p className={`mt-3 text-center ${me.isCopycat ? 'text-purple-300' : 'text-cipher'}`}>Goal: {me.isCopycat ? `get an innocent voted out, or survive ${ROUNDS} rounds` : 'find the Copycat and vote it out'}</p>
              </div>
              <button className={`${btnBig} mt-4`} onClick={() => match.begin()}>START ROUND 1<ArrowIcon /></button>
            </>
          )}
        </Modal>
      )

    case 'ask':
      return (
        <Modal>
          <Title>CHALLENGE</Title>
          <p>You challenge the <Face id={st.players[m.target].look} />. Which trait should they prove?</p>
          <p className="mt-1 text-cream/60">You'll only learn MATCH or MISMATCH — never the trait itself. {st.net ? 'It is checked onchain on encrypted data, and the verdict opens for you alone in a few seconds.' : 'One challenge per game.'}</p>
          <div className="mt-4 grid grid-cols-3 gap-2">
            {SLOTS.map((s, i) => <button key={s} className={btnMain} onClick={() => match.challengeSlot(i)}>{s.toUpperCase()}</button>)}
          </div>
          <button className={`${btnGhost} mt-3 w-full`} onClick={() => match.closeModal()}>CANCEL</button>
        </Modal>
      )

    case 'result':
      return (
        <Modal>
          <Title tone={m.match ? 'text-green-300' : 'text-red-400'}>{m.match ? 'MATCH ✓' : 'MISMATCH ✗'}</Title>
          {m.claim >= 0
            ? <p>The <Face id={st.players[m.target].look} /> answered <b className="text-lantern">{VALUES[m.slot][m.claim]}</b> for {SLOTS[m.slot]}.</p>
            : <p>You asked the <Face id={m.face ?? st.players[m.target].look} /> for their {SLOTS[m.slot]}. Their answer stays encrypted; only this verdict was opened, for you.</p>}
          <p className="mt-2 text-cream/80">
            {m.match
              ? 'Their answer is right. They really know this face — or got lucky.'
              : 'Wrong answer! A real owner always knows their own face. This one is very likely the Copycat.'}
          </p>
          <p className="mt-2 text-sm text-cipher">🔒 Only you saw this result. {m.claim >= 0 && "It's marked over their head on your screen."}</p>
          <button className={`${btnBig} mt-4`} onClick={() => match.closeModal()}>OK<ArrowIcon /></button>
        </Modal>
      )

    case 'answer': {
      const known = me.known[m.slot]
      return (
        <Modal>
          <Title>YOU'RE CHALLENGED</Title>
          <p>A <Face id={st.players[m.by].look} /> asks: <b className="text-lantern">“What is your {SLOTS[m.slot]}?”</b></p>
          <p className="mt-1 text-cream/60">
            {known === null ? 'You don\'t know this one... bluff!' : 'Your real answer is highlighted. You can lie, but it will show as a mismatch.'}
          </p>
          <div className="mt-4 grid grid-cols-4 gap-2">
            {VALUES[m.slot].map((v, i) => (
              <button key={v} className={i === known ? btnMain : btnGhost} onClick={() => match.answerChallenge(i)}>{v}</button>
            ))}
          </div>
        </Modal>
      )
    }

    case 'meeting':
      return (
        <Modal>
          <Title>TOWN MEETING · ROUND {st.round}</Title>
          <p>Everyone gathered at the well. Pick who to send away — your ballot is sealed until the count.</p>
          <div className="mt-3 flex flex-col gap-2">
            {m.seats.map((id, i) => {
              const mark = me.marks[id]
              return (
                <button
                  key={id}
                  disabled={id === st.me}
                  onClick={() => match.pickVote(id)}
                  className={`flex items-center justify-between rounded border-2 px-3 py-2 text-left disabled:opacity-50 ${m.choice === id ? 'border-lantern bg-lantern/15' : 'border-cream/30 hover:border-cream/70'}`}
                >
                  <span className="flex items-center gap-3"><SeatTag letter={'ABCD'[i]} /><Face id={st.players[id].look} />{id === st.me && <span className="text-cream/60">(you)</span>}</span>
                  <span className="flex gap-2">
                    {mark === 'mismatch' && <span className="text-red-400">✗ failed your challenge</span>}
                    {mark === 'match' && <span className="text-green-300">✓ passed</span>}
                  </span>
                </button>
              )
            })}
            <button onClick={() => match.pickVote(null)} className={`rounded border-2 px-3 py-2 text-left ${m.choice === null ? 'border-lantern bg-lantern/15' : 'border-cream/30 hover:border-cream/70'}`}>
              Skip — nobody this time
            </button>
          </div>
          <button className={`${btnBig} mt-4`} disabled={m.choice === undefined} onClick={() => match.castVote()}>🔒 CAST SEALED VOTE<ArrowIcon /></button>
        </Modal>
      )

    case 'tally': {
      const counts = new Map<number, number>(m.counts?.map((n, id) => [id, n] as const))
      if (!m.counts) Object.values(m.votes).forEach(v => { if (v !== null) counts.set(v, (counts.get(v) ?? 0) + 1) })
      return (
        <Modal>
          <Title>THE COUNT</Title>
          <p className="text-cream/70">Ballots stay sealed — only the totals are opened.</p>
          <div className="mt-3 flex flex-col gap-1">
            {st.players.map(p => (
              <div key={p.id} className="flex justify-between">
                <span className="flex items-center gap-2">{st.net && <SeatTag letter={'ABCD'[p.id]} />}<Face id={p.look} />{p.id === st.me && <span className="text-cream/60"> (you)</span>}</span>
                <span className="text-lantern">{counts.get(p.id) ?? 0} vote{counts.get(p.id) === 1 ? '' : 's'}</span>
              </div>
            ))}
          </div>
          <p className="mt-3">
            {m.eliminated === null
              ? m.final ? 'No majority — and that was the last meeting...' : 'No majority. Nobody is sent away. The game goes on.'
              : <>The village sends away a <Face id={st.players[m.eliminated].look} />{m.eliminated === st.me ? ' — that was you!' : '.'}</>}
          </p>
          <button className={`${btnBig} mt-4`} onClick={() => match.afterTally()}>
            {m.eliminated !== null || m.final ? 'REVEAL EVERYTHING' : st.net ? 'BACK TO THE VILLAGE' : `START ROUND ${st.round + 1}`}
          <ArrowIcon /></button>
        </Modal>
      )
    }

    case 'wait':
      return <Modal><Title>ONE MOMENT</Title><p>{m.text}</p></Modal>

    case 'activity':
      return <ActivityGame key={m.station} st={st} match={match} station={m.station} />

    case 'end':
      return <EndScreen st={st} match={match} />
  }
}

// ------------------------------------------------------------------ station mini-game
// 1. pick your answer (the trait this station tests)  2. stop the sweeping marker inside the gold zone
function ActivityGame({ st, match, station }: { st: MatchState; match: MatchLike; station: StationKind }) {
  const info = ACTIVITIES[station]
  const me = st.players[st.me]
  const known = me.known[info.slot]
  const result = st.modal?.kind === 'activity' ? st.modal.result : null
  const [choice, setChoice] = useState<number | null>(null)
  const [zone] = useState(() => 0.12 + Math.random() * (0.76 - TIMING_ZONE))
  const [pos, setPos] = useState(0)
  const posRef = useRef(0)
  const stopped = useRef(false)

  // the marker sweeps left -> right -> left until you stop it
  useEffect(() => {
    if (choice === null || result) return
    const t0 = performance.now()
    let raf = 0
    const tick = (now: number) => {
      const ph = ((now - t0) % SWEEP_MS) / SWEEP_MS
      posRef.current = ph < 0.5 ? ph * 2 : 2 - ph * 2
      setPos(posRef.current)
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [choice, result])

  const stop = () => {
    if (choice === null || result || stopped.current) return
    stopped.current = true
    const p = posRef.current
    match.finishActivity(choice, p >= zone && p <= zone + TIMING_ZONE)
  }
  useEffect(() => {
    if (choice === null || result) return
    const onKey = (e: KeyboardEvent) => { if (e.code === 'Space' || e.code === 'KeyF' || e.code === 'Enter') { e.preventDefault(); stop() } }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })
  // the result stays up a moment, then the village carries on
  useEffect(() => {
    if (!result) return
    const id = window.setTimeout(() => match.closeModal(), 1700)
    return () => clearTimeout(id)
  }, [result, match])

  return (
    <Modal>
      <Title>{info.name.toUpperCase()}</Title>
      {result?.sealed ? (
        <div className="py-4 text-center">
          <div className={`font-pixel text-2xl ${result.guess ? 'text-cipher' : result.hit ? 'text-green-300' : 'text-red-400'}`}>{result.guess ? 'GUESSED' : result.hit ? 'HIT!' : 'MISS'}</div>
          <p className="mt-3 text-cream/80">
            {result.guess ? "You don't know this trait, so it's a HIT only if your guess is right." : result.hit ? 'Right answer, good timing.' : result.wrong ? 'Wrong answer.' : 'Right answer, bad timing.'}
            {' '}The others see HIT or MISS over your head when the round opens.
          </p>
        </div>
      ) : result ? (
        <div className="py-4 text-center">
          <div className={`font-pixel text-2xl ${result.hit ? 'text-green-300' : 'text-red-400'}`}>{result.hit ? 'HIT!' : 'MISS'}</div>
          <p className="mt-3 text-cream/80">
            {result.hit ? (result.regained ? 'Your challenge is ready again (C).' : 'Everyone watching saw you hit it.')
              : result.wrong ? 'Wrong answer. Anyone watching saw the miss.' : 'Right answer, bad timing. Anyone watching saw the miss.'}
          </p>
        </div>
      ) : choice === null ? (
        <>
          <p>{info.pick}</p>
          <p className="mt-1 text-cream/60">
            {known === null ? "You don't know this trait of your face... guess, or walk away." : 'Your real answer is highlighted. Anyone nearby will see if you hit or miss, not your answer.'}
          </p>
          <div className="mt-4 grid grid-cols-4 gap-2">
            {VALUES[info.slot].map((v, i) => (
              <button key={v} className={i === known ? btnMain : btnGhost} onClick={() => { play('aim', 0.6); setChoice(i) }}>{v}</button>
            ))}
          </div>
          <button className={`${btnGhost} mt-3 w-full`} onClick={() => match.closeModal()}>WALK AWAY</button>
        </>
      ) : (
        <>
          <p>Stop the marker inside the gold zone. Press <b>SPACE</b> or click.</p>
          <button onClick={stop} className="relative mt-4 block h-10 w-full overflow-hidden rounded border-2 border-cream/40 bg-night2" aria-label={`${info.verb} now`}>
            <span className="absolute inset-y-0 bg-lantern/70" style={{ left: `${zone * 100}%`, width: `${TIMING_ZONE * 100}%` }} />
            <span className="absolute inset-y-0 w-1.5 -translate-x-1/2 bg-cream shadow-[0_0_8px_rgba(255,255,255,0.8)]" style={{ left: `${pos * 100}%` }} />
          </button>
          <button className={`${btnBig} mt-4`} onClick={stop}>{info.verb}! ({VALUES[info.slot][choice]})<ArrowIcon /></button>
        </>
      )}
    </Modal>
  )
}

function EndScreen({ st, match }: { st: MatchState; match: MatchLike }) {
  if (st.net) return <OnchainEnd st={st} match={match} />
  const crewWon = st.winner === 'crew'
  const me = st.players[st.me]
  const youWon = me.isCopycat ? !crewWon : crewWon
  const who = (id: number) => <><Face id={id} /> <span className="text-cream/50">(player {id + 1}{id === st.me ? ', you' : ''})</span></>
  return (
    <Modal wide>
      <Title tone={crewWon ? 'text-cipher' : 'text-purple-300'}>{crewWon ? '🛡 THE CREW WIN' : '🐱 THE COPYCAT WINS'}</Title>
      <p>{st.endReason} <b className={youWon ? 'text-green-300' : 'text-red-400'}>{youWon ? 'You won!' : 'You lost.'}</b></p>

      <h3 className="mt-4 font-pixel text-[10px] text-cream/60">ROLES (now decrypted)</h3>
      {st.players.map(p => (
        <div key={p.id} className="flex flex-wrap justify-between gap-2">
          <span>{who(p.id)}{p.look !== p.id && <span className="text-purple-300"> → wore the {HEROES[p.look].name}'s face</span>}</span>
          <span className={p.isCopycat ? 'text-purple-300' : 'text-cipher'}>{p.isCopycat ? 'COPYCAT' : 'Crew'}</span>
        </div>
      ))}

      <h3 className="mt-4 font-pixel text-[10px] text-cream/60">COPY LOG</h3>
      {st.copies.length === 0 ? <div className="text-cream/60">The Copycat never copied anyone.</div> : st.copies.map((c, i) => (
        <div key={i}>Round {c.round}: {who(c.by)} copied {who(c.target)} and learned its {SLOTS[c.slot]}.</div>
      ))}

      <h3 className="mt-4 font-pixel text-[10px] text-cream/60">CHALLENGES</h3>
      {st.challenges.length === 0 ? <div className="text-cream/60">No challenges.</div> : st.challenges.map((c, i) => (
        <div key={i}>Round {c.round}: {who(c.by)} asked {who(c.target)} for {SLOTS[c.slot]} → {VALUES[c.slot][c.claim]} · <b className={c.match ? 'text-green-300' : 'text-red-400'}>{c.match ? 'MATCH' : 'MISMATCH'}</b></div>
      ))}

      <h3 className="mt-4 font-pixel text-[10px] text-cream/60">BALLOTS (now opened)</h3>
      {st.votes.map((v, i) => (
        <div key={i}>
          Round {v.round}:{' '}
          {st.players.map(p => {
            const t = v.votes[p.id]
            return <span key={p.id} className="mr-3 whitespace-nowrap"><Dot id={p.id} /> → {t === null ? 'skip' : <>{HEROES[t].name} <span className="text-cream/50">(p{t + 1})</span></>}</span>
          })}
          {v.eliminated === null ? <span className="text-cream/50">· nobody out</span> : <span className="text-lantern">· player {v.eliminated + 1} out</span>}
        </div>
      ))}

      <button className={`${btnBig} mt-5`} onClick={() => match.restart()}>PLAY AGAIN<ArrowIcon /></button>
    </Modal>
  )
}

/** the end of an onchain game: only what was really revealed is listed */
function OnchainEnd({ st, match }: { st: MatchState; match: MatchLike }) {
  const { chain, names } = st.net!
  const crewWon = st.winner === 'crew'
  const me = st.players[st.me]
  const youWon = me.isCopycat ? !crewWon : crewWon
  const short = (a?: string) => (a ? `${a.slice(0, 6)}…${a.slice(-4)}` : '')
  return (
    <Modal wide>
      {chain.cancelled ? <Title>GAME CANCELLED</Title> : <Title tone={crewWon ? 'text-cipher' : 'text-purple-300'}>{crewWon ? '🛡 THE CREW WIN' : '🐱 THE COPYCAT WINS'}</Title>}
      <p>{st.endReason} {!chain.cancelled && <b className={youWon ? 'text-green-300' : 'text-red-400'}>{youWon ? 'You won!' : 'You lost.'}</b>}</p>

      {!chain.cancelled && (
        <>
          <h3 className="mt-4 font-pixel text-[10px] text-cream/60">ROLES (decrypted onchain, with Zama's proof)</h3>
          {st.players.map(p => (
            <div key={p.id} className="flex flex-wrap justify-between gap-2">
              <span>
                {names[p.id]}{p.id === st.me && <span className="text-cream/50"> (you)</span>} <span className="text-cream/50">ended as the</span> <Face id={p.look} />{' '}
                <a className="text-base text-cream/50 underline hover:text-lantern" href={`https://sepolia.etherscan.io/address/${chain.wallets[p.id]}`} target="_blank" rel="noreferrer">{short(chain.wallets[p.id])}</a>
              </span>
              <span className={p.isCopycat ? 'text-purple-300' : 'text-cipher'}>{p.isCopycat ? 'COPYCAT' : 'Crew'}</span>
            </div>
          ))}
        </>
      )}

      <h3 className="mt-4 font-pixel text-[10px] text-cream/60">STOLEN FACES</h3>
      {chain.copyLog.length === 0 ? <div className="text-cream/60">You saw no face being copied.</div> : chain.copyLog.map((c, i) => (
        <div key={i}>Round {c.round}: the Copycat took the <Face id={c.face} />'s face.</div>
      ))}

      <h3 className="mt-4 font-pixel text-[10px] text-cream/60">YOUR CHALLENGES</h3>
      {st.challenges.length === 0 ? <div className="text-cream/60">None.</div> : st.challenges.map((c, i) => (
        <div key={i}>Round {c.round}: {SLOTS[c.slot]} → <b className={c.match ? 'text-green-300' : 'text-red-400'}>{c.match ? 'MATCH' : 'MISMATCH'}</b></div>
      ))}

      <h3 className="mt-4 font-pixel text-[10px] text-cream/60">VOTES (totals only; ballots stay encrypted)</h3>
      {chain.voteLog.length === 0 ? <div className="text-cream/60">None.</div> : chain.voteLog.map((v, i) => (
        <div key={i}>Round {v.round}: {v.counts.map((n, a) => `${'ABCD'[a]} ${n}`).join(' · ')} {v.eliminated === null ? <span className="text-cream/50">· nobody out</span> : <span className="text-lantern">· {'ABCD'[v.eliminated]} out</span>}</div>
      ))}

      <button className={`${btnBig} mt-5`} onClick={() => match.restart()}>BACK TO THE LOBBY<ArrowIcon /></button>
    </Modal>
  )
}
