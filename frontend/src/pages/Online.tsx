// "Play with players": the online lobby.
//  1. pick a name, then CREATE a room (you get a 4-letter room ID) or JOIN one with its ID
//  2. the room: share the ID / link, wait until 4 players are in, the host starts the game
// A link like ?online&room=ABCD opens this page with the ID already filled in.
import { useEffect, useState, useSyncExternalStore, type FormEvent, type ReactNode } from 'react'
import { NetClient } from '../net/client'
import { MAX_PLAYERS, type RoomInfo } from '../net/protocol'
import { PrimaryButton, SecondaryButton, card, quietBorder, heroSrc } from '../landing/ui'

const NAME_KEY = 'copycat.name'
const ID_LETTERS = /[^ABCDEFGHJKLMNPQRSTUVWXYZ]/g          // the server's alphabet (no I / O)

const readName = () => { try { return localStorage.getItem(NAME_KEY) ?? '' } catch { return '' } }
const saveName = (n: string) => { try { localStorage.setItem(NAME_KEY, n) } catch { /* private mode */ } }

export default function Online({ onBack, onBots }: { onBack: () => void; onBots: () => void }) {
  // one connection while this page is open (made in an effect, so React's dev double-mount can't leak one)
  const [net, setNet] = useState<NetClient | null>(null)
  useEffect(() => {
    const n = new NetClient()
    setNet(n)
    return () => n.close()
  }, [])
  if (!net) return <main className="min-h-full bg-night" />
  return <Lobby net={net} onBack={onBack} onBots={onBots} />
}

function Lobby({ net, onBack, onBots }: { net: NetClient; onBack: () => void; onBots: () => void }) {
  const snap = useSyncExternalStore(net.subscribe, net.getSnapshot)

  // keep the room ID in the address bar while you're in a room, so the link can be copied from it.
  // (Only touched once a room exists or is left: an invite link's ID must survive until the join form reads it.)
  const code = snap.room?.code ?? null
  const [hadRoom, setHadRoom] = useState(false)
  useEffect(() => {
    if (code) setHadRoom(true)
    if (!code && !hadRoom) return
    const url = code ? `?online&room=${code}` : '?online'
    if (window.location.search !== url) window.history.replaceState(window.history.state, '', url)
  }, [code, hadRoom])

  const leaveAndBack = () => { net.leave(); onBack() }

  return (
    <main className="relative min-h-full overflow-x-hidden bg-night text-cream">
      <div className="pointer-events-none absolute inset-0" aria-hidden="true">
        <img src="/landing/village.webp" alt="" className="h-full w-full object-cover opacity-25" />
        <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_center,transparent_20%,#14102a_80%)]" />
      </div>

      <header className="relative z-10 mx-auto flex h-16 max-w-[1040px] items-center justify-between px-4">
        <button onClick={leaveAndBack} className="flex items-center gap-3 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-lantern" aria-label="Back to the home page">
          <img src="/brand/logo-mark.svg" alt="" className="h-10 w-auto" draggable={false} />
          <img src="/brand/logo-word.svg?v=3" alt="" className="h-4 w-auto sm:h-5" draggable={false} />
        </button>
        <button onClick={leaveAndBack} className="text-xl text-cream/80 hover:text-lantern">← Back</button>
      </header>

      <div className="relative z-10 mx-auto flex max-w-[1040px] flex-col items-center px-4 pb-16 pt-6">
        {snap.status === 'connecting' && <Status title="CONNECTING..." text="Reaching the village server." />}
        {snap.status === 'closed' && (
          <Status title="CAN'T REACH THE SERVER" text="The online game server isn't answering. Check your connection, or play with bots for now.">
            <div className="mt-6 flex flex-col gap-3 sm:flex-row">
              <PrimaryButton onClick={() => net.reconnect()}>TRY AGAIN</PrimaryButton>
              <SecondaryButton onClick={onBots}>PLAY WITH BOTS</SecondaryButton>
            </div>
          </Status>
        )}
        {snap.status === 'open' && !snap.room && <Home net={net} notice={snap.notice} />}
        {snap.status === 'open' && snap.room && !snap.match && <Room net={net} room={snap.room} notice={snap.notice} />}
        {snap.status === 'open' && snap.room && snap.match && (
          <Status title="THE GAME HAS STARTED" text="All four villagers are in. The online village map is the next piece being built, so for now this is as far as an online game goes.">
            <div className="mt-6"><SecondaryButton onClick={() => net.leave()}>LEAVE THE ROOM</SecondaryButton></div>
          </Status>
        )}
      </div>

      {snap.error && (
        <div role="alert" className="fixed inset-x-0 bottom-6 z-20 mx-auto w-fit max-w-[90vw] rounded-lg border-2 border-red-400 bg-night px-5 py-3 text-xl text-red-300 shadow-2xl">
          {snap.error}
        </div>
      )}
    </main>
  )
}

function Status({ title, text, children }: { title: string; text: string; children?: ReactNode }) {
  return (
    <div className="mt-16 flex max-w-lg flex-col items-center text-center">
      <h1 className="font-pixel text-sm leading-7 text-lantern md:text-base">{title}</h1>
      <p className="mt-4 text-2xl leading-8 text-cream/80">{text}</p>
      {children}
    </div>
  )
}

// ---------------------------------------------------------------- name + create / join
function Home({ net, notice }: { net: NetClient; notice: string | null }) {
  const [name, setName] = useState(readName)
  const [code, setCode] = useState(() => (new URLSearchParams(window.location.search).get('room') ?? '').toUpperCase().replace(ID_LETTERS, '').slice(0, 4))
  const [nameMissing, setNameMissing] = useState(false)

  const withName = (fn: (n: string) => void) => {
    const n = name.trim()
    if (!n) { setNameMissing(true); document.getElementById('cc-name')?.focus(); return }
    saveName(n)
    fn(n)
  }
  const create = () => withName(n => net.create(n))
  const join = (e: FormEvent) => { e.preventDefault(); if (code.length === 4) withName(n => net.join(code, n)) }

  return (
    <div className="flex w-full max-w-3xl flex-col items-center">
      <h1 className="text-center font-pixel text-base leading-8 text-cream md:text-xl">PLAY WITH PLAYERS</h1>
      <p className="mt-3 text-center text-2xl leading-8 text-cream/75">Create a room and share its ID with three friends, or join theirs.</p>
      {notice && <p className="mt-4 rounded-lg border-2 border-lantern/60 px-4 py-2 text-xl text-lantern">{notice}</p>}

      <label className="mt-8 flex w-full max-w-sm flex-col gap-2">
        <span className="font-pixel text-[10px] text-cream/70">YOUR NAME</span>
        <input
          id="cc-name"
          value={name}
          maxLength={14}
          autoComplete="nickname"
          placeholder="e.g. Robin"
          onChange={e => { setName(e.target.value); setNameMissing(false) }}
          className={`h-12 rounded-lg border-2 bg-night2 px-4 text-2xl text-cream placeholder:text-cream/30 focus:outline-none ${nameMissing ? 'border-red-400' : 'border-cream/30 focus:border-lantern'}`}
        />
        {nameMissing && <span className="text-lg text-red-300">Type a name first, so the others know who you are.</span>}
      </label>

      <div className="mt-8 grid w-full gap-5 md:grid-cols-2">
        <section className={`${card} ${quietBorder} flex flex-col p-6`}>
          <h2 className="font-pixel text-xs text-lantern">CREATE A ROOM</h2>
          <p className="mt-3 flex-1 text-xl leading-7 text-cream/75">You get a new 4-letter room ID. Send it to three friends. You're the host, so you start the game.</p>
          <PrimaryButton onClick={create} className="mt-5 w-full">CREATE ROOM</PrimaryButton>
        </section>

        <form onSubmit={join} className={`${card} ${quietBorder} flex flex-col p-6`}>
          <h2 className="font-pixel text-xs text-cipher">JOIN A ROOM</h2>
          <p className="mt-3 text-xl leading-7 text-cream/75">Got an ID from a friend? Type it here.</p>
          <label className="mt-4 flex flex-col gap-2">
            <span className="font-pixel text-[10px] text-cream/70">ROOM ID</span>
            <input
              value={code}
              onChange={e => setCode(e.target.value.toUpperCase().replace(ID_LETTERS, '').slice(0, 4))}
              placeholder="ABCD"
              autoCapitalize="characters"
              autoComplete="off"
              spellCheck={false}
              inputMode="text"
              className="h-14 rounded-lg border-2 border-cream/30 bg-night px-4 text-center font-pixel text-xl tracking-[0.5em] text-cream placeholder:text-cream/20 focus:border-cipher focus:outline-none"
            />
          </label>
          <button
            type="submit"
            disabled={code.length !== 4}
            className="cc-btn cc-btn--secondary mt-5 w-full border-2 border-cipher/60 bg-night/40 font-pixel text-[11px] leading-5 text-cipher hover:border-cipher disabled:cursor-not-allowed disabled:opacity-40"
          >
            JOIN ROOM
            <span className="cc-btn__icon" aria-hidden="true">
              <svg height="24" width="24" viewBox="0 0 24 24"><path d="M16.172 11l-5.364-5.364 1.414-1.414L20 12l-7.778 7.778-1.414-1.414L16.172 13H4v-2z" fill="currentColor" /></svg>
            </span>
          </button>
        </form>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------- the room
function Room({ net, room, notice }: { net: NetClient; room: RoomInfo; notice: string | null }) {
  const [copied, setCopied] = useState<'id' | 'link' | null>(null)
  const isHost = room.you === room.host
  const missing = MAX_PLAYERS - room.names.length
  const link = `${window.location.origin}/?online&room=${room.code}`

  const copy = async (what: 'id' | 'link') => {
    try { await navigator.clipboard.writeText(what === 'id' ? room.code : link) } catch { return }
    setCopied(what)
    window.setTimeout(() => setCopied(null), 1600)
  }

  return (
    <div className="flex w-full max-w-2xl flex-col items-center text-center">
      <span className="font-pixel text-[10px] text-cream/60">ROOM ID</span>
      <div className="mt-3 font-pixel text-4xl tracking-[0.3em] text-lantern md:text-5xl" aria-label={`Room ID ${room.code.split('').join(' ')}`}>{room.code}</div>
      <div className="mt-5 flex flex-wrap justify-center gap-3">
        <button onClick={() => copy('id')} className="rounded-lg border-2 border-cream/30 px-4 py-2 font-pixel text-[10px] text-cream hover:border-lantern hover:text-lantern">
          {copied === 'id' ? 'COPIED ✓' : 'COPY ID'}
        </button>
        <button onClick={() => copy('link')} className="rounded-lg border-2 border-cream/30 px-4 py-2 font-pixel text-[10px] text-cream hover:border-lantern hover:text-lantern">
          {copied === 'link' ? 'COPIED ✓' : 'COPY INVITE LINK'}
        </button>
      </div>
      {notice && <p className="mt-5 rounded-lg border-2 border-lantern/60 px-4 py-2 text-xl text-lantern">{notice}</p>}

      <ul className="mt-8 grid w-full grid-cols-2 gap-4 sm:grid-cols-4">
        {Array.from({ length: MAX_PLAYERS }, (_, i) => {
          const name = room.names[i]
          return (
            <li key={i} className={`${card} flex flex-col items-center p-4 ${name ? (i === room.you ? 'border-lantern' : quietBorder) : 'border-dashed border-cream/15'}`}>
              <img src={heroSrc(i)} alt="" className={`h-16 w-auto ${name ? '' : 'opacity-20 grayscale'}`} />
              <span className={`mt-3 max-w-full truncate text-xl ${name ? 'text-cream' : 'text-cream/35'}`}>{name ?? 'waiting...'}</span>
              <span className="mt-1 h-5 text-base text-cream/50">
                {name && i === room.host ? 'host' : ''}{name && i === room.you ? (i === room.host ? ' · you' : 'you') : ''}
              </span>
            </li>
          )
        })}
      </ul>
      <p className="mt-3 text-lg text-cream/45">Faces are dealt at random when the game starts.</p>

      <div className="mt-8 flex w-full flex-col items-center gap-3">
        {isHost ? (
          <>
            <PrimaryButton onClick={() => net.start()} disabled={missing > 0}>START GAME</PrimaryButton>
            <p className="text-xl text-cream/70">{missing > 0 ? `Waiting for ${missing} more player${missing === 1 ? '' : 's'}. Copycat needs exactly 4.` : 'Everyone is here. Start when ready!'}</p>
          </>
        ) : (
          <p className="text-xl text-cream/70">{missing > 0 ? `Waiting for ${missing} more player${missing === 1 ? '' : 's'}...` : `Waiting for ${room.names[room.host]} to start the game...`}</p>
        )}
        <button onClick={() => net.leave()} className="mt-2 text-xl text-cream/60 underline-offset-4 hover:text-lantern hover:underline">Leave room</button>
      </div>
    </div>
  )
}
