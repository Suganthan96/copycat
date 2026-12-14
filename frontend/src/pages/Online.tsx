// "Play with players": the online lobby. The game is onchain (Sepolia + Zama FHEVM).
//  1. connect a wallet, make the game wallet (one signature), top it up with a little Sepolia ETH
//  2. pick a name, then CREATE a room (a 4-letter room ID) or JOIN one with its ID
//  3. the room: share the ID / link, wait until 4 players are in, the host starts the game
//  4. decrypt your role, and walk into the village
// A link like ?online&room=ABCD opens this page with the ID already filled in.
// ?online&p=2 (3, 4...) gives this tab its own game wallet, to try a whole game alone in four tabs.
import { useEffect, useState, useSyncExternalStore, type FormEvent, type ReactNode } from 'react'
import { formatEther } from 'viem'
import { CHIP, EXPLORER, GAME_ADDRESS } from '../chain/config'
import { Lobby as LobbyStore, type LobbySnap } from '../chain/lobby'
import { Phase } from '../chain/player'
import { getWallet, subscribeWallet } from '../chain/mainWallet'
import { LOW_BALANCE, nameKey, slotParam } from '../chain/wallet'
import { copyText } from '../clipboard'
import { MAX_PLAYERS } from '../net/protocol'
import { PrimaryButton, SecondaryButton, card, quietBorder, heroSrc } from '../landing/ui'
import WalletButton from '../landing/WalletButton'
import { GameView } from './Game'
import ChainHud from './ChainHud'

const ID_LETTERS = /[^ABCDEFGHJKLMNPQRSTUVWXYZ]/g          // the room-ID alphabet (no I / O)

const readName = () => { try { return localStorage.getItem(nameKey()) ?? '' } catch { return '' } }
const saveName = (n: string) => { try { localStorage.setItem(nameKey(), n) } catch { /* private mode */ } }
const slotUrl = () => (slotParam() === '1' ? '' : `&p=${slotParam()}`)
const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`

export default function Online({ onBack, onBots }: { onBack: () => void; onBots: () => void }) {
  // made in an effect, so React's dev double-mount can't leak one
  const [store, setStore] = useState<LobbyStore | null>(null)
  useEffect(() => {
    const s = new LobbyStore()
    setStore(s)
    if (import.meta.env.DEV) Object.assign(window, { __lobby: s })
    return () => s.close()
  }, [])
  if (!store) return <main className="min-h-full bg-night" />
  return <Lobby store={store} onBack={onBack} onBots={onBots} />
}

function Lobby({ store, onBack, onBots }: { store: LobbyStore; onBack: () => void; onBots: () => void }) {
  const snap = useSyncExternalStore(store.subscribe, store.getSnapshot)

  // keep the room ID in the address bar while you're in a room, so the link can be copied from it.
  // (Only touched once a room exists or is left: an invite link's ID must survive until the join form reads it.)
  const code = snap.code
  const [hadRoom, setHadRoom] = useState(false)
  useEffect(() => {
    if (code) setHadRoom(true)
    if (!code && !hadRoom) return
    const url = `?online${code ? `&room=${code}` : ''}${slotUrl()}`
    if (window.location.search !== url) window.history.replaceState(window.history.state, '', url)
  }, [code, hadRoom])

  if (snap.match) {
    // EXIT forgets the room, so coming back doesn't walk you straight into it again
    return <GameView match={snap.match} onExit={() => { store.drop(); onBack() }}><ChainHud match={snap.match} /></GameView>
  }
  const funded = snap.balance !== null && snap.balance >= LOW_BALANCE
  const inGame = snap.room && snap.room.phase !== Phase.Lobby

  return (
    <main className="relative min-h-full overflow-x-hidden bg-night text-cream">
      <div className="pointer-events-none absolute inset-0" aria-hidden="true">
        <img src="/landing/village.webp" alt="" className="h-full w-full object-cover opacity-25" />
        <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_center,transparent_20%,#14102a_80%)]" />
      </div>

      <header className="relative z-20 mx-auto flex h-16 max-w-[1040px] items-center justify-between px-4">
        <button onClick={() => { store.drop(); onBack() }} className="flex items-center gap-3 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-lantern" aria-label="Back to the home page">
          <img src="/brand/logo-mark.svg" alt="" className="h-10 w-auto" draggable={false} />
          <img src="/brand/logo-word.svg?v=3" alt="" className="hidden h-4 w-auto sm:block sm:h-5" draggable={false} />
        </button>
        <div className="flex items-center gap-4">
          <WalletButton />
          <button onClick={() => { store.drop(); onBack() }} className="text-xl text-cream/80 hover:text-lantern">← Back</button>
        </div>
      </header>

      <div className="relative z-10 mx-auto flex max-w-[1040px] flex-col items-center px-4 pb-16 pt-6">
        {!snap.game ? <Connect store={store} snap={snap} onBots={onBots} />
          : inGame ? <Enter store={store} snap={snap} />
          : (
            <>
              {snap.room ? <Room store={store} snap={snap} /> : funded ? <Home store={store} snap={snap} /> : <TopUp store={store} snap={snap} />}
              <WalletBar store={store} snap={snap} />
            </>
          )}
      </div>

      {snap.busy && (
        <div role="status" className="fixed inset-x-0 bottom-6 z-20 mx-auto w-fit max-w-[90vw] rounded-lg border-2 border-cipher bg-night px-5 py-3 text-xl text-cipher shadow-2xl">
          <span className="mr-3 inline-block animate-spin">◌</span>{snap.busy}
        </div>
      )}
      {snap.error && !snap.busy && (
        <button onClick={() => store.clearError()} role="alert" className="fixed inset-x-0 bottom-6 z-20 mx-auto w-fit max-w-[90vw] rounded-lg border-2 border-red-400 bg-night px-5 py-3 text-left text-xl text-red-300 shadow-2xl">
          {snap.error} <span className="text-cream/50">(dismiss)</span>
        </button>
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

// ---------------------------------------------------------------- wallet steps
function Connect({ store, snap, onBots }: { store: LobbyStore; snap: LobbySnap; onBots: () => void }) {
  const w = useSyncExternalStore(subscribeWallet, getWallet)
  return (
    <Status
      title={w.account ? 'ONE SIGNATURE TO GO' : 'PLAY WITH PLAYERS'}
      text={w.account
        ? 'Your wallet is connected. Sign once (free): that makes a small game wallet in this browser, so you are not asked to confirm every move.'
        : 'The game runs on the Sepolia test network. Connect a wallet (MetaMask, Rabby, Coinbase...) and sign once (free): that makes a small game wallet in this browser, so you are not asked to confirm every move.'}
    >
      <div className="mt-6 flex flex-col gap-3 sm:flex-row">
        <PrimaryButton onClick={() => void store.connect()} disabled={!!snap.busy}>{w.account ? 'SIGN TO PLAY' : 'CONNECT WALLET'}</PrimaryButton>
        <SecondaryButton onClick={onBots}>PLAY WITH BOTS</SecondaryButton>
      </div>
    </Status>
  )
}

function TopUp({ store, snap }: { store: LobbyStore; snap: LobbySnap }) {
  if (snap.balance === null) return <Status title="CHECKING YOUR GAME WALLET..." text="Asking Sepolia for its balance." />
  return (
    <Status title="TOP UP YOUR GAME WALLET" text="Your game wallet pays the test-network fees for you. Send it 0.02 Sepolia ETH once; that covers about one or two games, and you can withdraw what is left.">
      <div className="mt-6"><PrimaryButton onClick={() => void store.fund()} disabled={!!snap.busy}>ADD 0.02 SEPOLIA ETH</PrimaryButton></div>
    </Status>
  )
}

function WalletBar({ store, snap }: { store: LobbyStore; snap: LobbySnap }) {
  return (
    <div className="mt-10 flex flex-col items-center gap-1 text-center text-lg text-cream/60">
      <span>
        Game wallet <a className="underline hover:text-lantern" href={`${EXPLORER}/address/${snap.game}`} target="_blank" rel="noreferrer">{short(snap.game!)}</a>
        {snap.balance !== null && <> · {Number(formatEther(snap.balance)).toFixed(4)} Sepolia ETH</>}
        {snap.balance !== null && snap.balance < LOW_BALANCE && snap.room && <> · <button className="text-lantern underline" disabled={!!snap.busy} onClick={() => void store.fund()}>top up</button></>}
        {snap.balance !== null && snap.balance > 0n && !snap.room && <> · <button className="underline hover:text-lantern" disabled={!!snap.busy} onClick={() => void store.withdraw()}>withdraw</button></>}
      </span>
      <span>
        {snap.ready === 'loading' && "Getting Zama's encryption key ready (first time takes a minute)..."}
        {snap.ready === 'ready' && <span className="text-green-300">Encryption ready</span>}
        {snap.ready === 'failed' && <button className="text-red-300 underline" onClick={() => store.prepare()}>Encryption couldn't start. Try again</button>}
        {' · '}<a className="underline hover:text-lantern" href={`${EXPLORER}/address/${GAME_ADDRESS}`} target="_blank" rel="noreferrer">game contract</a>
      </span>
    </div>
  )
}

function Enter({ store, snap }: { store: LobbyStore; snap: LobbySnap }) {
  return (
    <Status title="THE CARDS ARE DEALT" text="Roles, faces and traits are sealed on Sepolia. Nobody can read yours except you: your game wallet signs, and Zama's network decrypts it into this browser only.">
      <div className="mt-6 flex flex-col items-center gap-3">
        <PrimaryButton onClick={() => void store.enter()} disabled={!!snap.busy}>DECRYPT MY ROLE</PrimaryButton>
        <span className="text-lg text-cream/50">The round clock is already running.</span>
      </div>
    </Status>
  )
}

// ---------------------------------------------------------------- name + create / join
/** the most a host can ask each player to stake (test chips, so this only keeps numbers sane) */
const MAX_STAKE = 1000

function Home({ store, snap }: { store: LobbyStore; snap: LobbySnap }) {
  const notice = snap.notice
  const [custom, setCustom] = useState(false)
  const [amount, setAmount] = useState('')
  const stake = custom ? Number(amount) || 0 : 0
  const badAmount = custom && (stake < 1 || stake > MAX_STAKE)
  const [name, setName] = useState(readName)
  const [code, setCode] = useState(() => (new URLSearchParams(window.location.search).get('room') ?? '').toUpperCase().replace(ID_LETTERS, '').slice(0, 4))
  const [nameMissing, setNameMissing] = useState(false)

  const withName = (fn: () => void) => {
    const n = name.trim()
    if (!n) { setNameMissing(true); document.getElementById('cc-name')?.focus(); return }
    saveName(n)
    store.setName(n)
    fn()
  }
  const create = () => { if (badAmount) { document.getElementById('cc-stake')?.focus(); return } withName(() => void store.create(stake)) }
  const join = (e: FormEvent) => { e.preventDefault(); if (code.length === 4) withName(() => void store.join(code)) }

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
          autoComplete="off"
          spellCheck={false}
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
          <fieldset className="mt-4">
            <legend className="font-pixel text-[10px] text-cream/70">STAKE PER PLAYER</legend>
            <div className="mt-2 flex gap-2">
              {[false, true].map(c => (
                <button key={String(c)} type="button" aria-pressed={custom === c} onClick={() => { setCustom(c); if (c) setTimeout(() => document.getElementById('cc-stake')?.focus()) }} className={`flex-1 rounded-lg border-2 px-2 py-2 text-lg ${custom === c ? 'border-lantern text-lantern' : 'border-cream/30 text-cream/70 hover:border-cream/60'}`}>
                  {c ? 'Custom' : 'Free'}
                </button>
              ))}
            </div>
            {custom && (
              <>
                <label className="mt-3 flex items-center gap-3">
                  <input
                    id="cc-stake"
                    inputMode="numeric"
                    autoComplete="off"
                    placeholder="e.g. 25"
                    value={amount}
                    onChange={e => setAmount(e.target.value.replace(/\D/g, '').slice(0, 4))}
                    className={`h-11 w-28 rounded-lg border-2 bg-night2 px-3 text-xl text-cream placeholder:text-cream/30 focus:outline-none ${badAmount && amount ? 'border-red-400' : 'border-cream/30 focus:border-lantern'}`}
                  />
                  <span className="text-lg text-cream/70">chips each (1 to {MAX_STAKE})</span>
                </label>
                <p className="mt-2 text-lg leading-6 text-cream/60">Free test chips with encrypted balances. Crew split the pot; the Copycat takes it all.</p>
              </>
            )}
          </fieldset>
          <PrimaryButton onClick={create} disabled={!!snap.busy || badAmount} className="mt-5 w-full">CREATE ROOM</PrimaryButton>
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
            disabled={code.length !== 4 || !!snap.busy}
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
function Room({ store, snap }: { store: LobbyStore; snap: LobbySnap }) {
  const { notice, busy } = snap
  const onchain = snap.room!
  const players = onchain.players.slice(0, onchain.seats)
  const host = players.findIndex(p => p === onchain.host)
  const room = { code: snap.code!, you: snap.seat, host, names: players.map((p, i) => snap.names[p.toLowerCase()] ?? `Player ${i + 1}`) }
  const [copied, setCopied] = useState<'id' | 'link' | null>(null)
  const isHost = room.you === room.host
  const missing = MAX_PLAYERS - room.names.length
  // `localhost` means nothing to a friend: in development, invite to this computer's Wi-Fi address instead
  const [origin, setOrigin] = useState(window.location.origin)
  useEffect(() => {
    if (!import.meta.env.DEV || !['localhost', '127.0.0.1'].includes(window.location.hostname)) return
    fetch('/__lan').then(r => r.json()).then((o: { origin: string | null }) => { if (o.origin) setOrigin(o.origin) }).catch(() => {})
  }, [])
  const link = `${origin}/?online&room=${room.code}`

  const copy = async (what: 'id' | 'link') => {
    if (!await copyText(what === 'id' ? room.code : link)) return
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
      <p className="mt-3 select-all break-all text-lg text-cream/60">{link}</p>
      {notice && <p className="mt-5 rounded-lg border-2 border-lantern/60 px-4 py-2 text-xl text-lantern">{notice}</p>}

      <ul className="mt-8 grid w-full grid-cols-2 gap-4 sm:grid-cols-4">
        {Array.from({ length: MAX_PLAYERS }, (_, i) => {
          const name = room.names[i]
          return (
            <li key={i} className={`${card} flex flex-col items-center p-4 ${name ? (i === room.you ? 'border-lantern' : quietBorder) : 'border-dashed border-cream/15'}`}>
              <img src={heroSrc(i)} alt="" className={`h-16 w-auto ${name ? '' : 'opacity-20 grayscale'}`} />
              <span className={`mt-3 max-w-full truncate text-xl ${name ? 'text-cream' : 'text-cream/35'}`}>{name ?? 'waiting...'}</span>
              {players[i] && <a className="text-base text-cream/40 hover:text-lantern" href={`${EXPLORER}/address/${players[i]}`} target="_blank" rel="noreferrer">{short(players[i])}</a>}
              {isHost && i !== room.you && name && <button className="text-base text-cream/40 underline hover:text-red-300" disabled={!!busy} onClick={() => void store.kick(i)}>remove</button>}
              <span className="mt-1 h-5 text-base text-cream/50">
                {name && i === room.host ? 'host' : ''}{name && i === room.you ? (i === room.host ? ' · you' : 'you') : ''}
              </span>
            </li>
          )
        })}
      </ul>
      <p className="mt-3 text-lg text-cream/45">Faces are dealt at random, on encrypted data, when the game starts.{onchain.stake > 0n ? ` Stake: ${onchain.stake / CHIP} chips each.` : ''}</p>

      <div className="mt-8 flex w-full flex-col items-center gap-3">
        {isHost ? (
          <>
            <PrimaryButton onClick={() => void store.start()} disabled={missing > 0 || !!busy || snap.ready !== 'ready'}>START GAME</PrimaryButton>
            <p className="text-xl text-cream/70">{missing > 0 ? `Waiting for ${missing} more player${missing === 1 ? '' : 's'}. Copycat needs exactly 4.` : snap.ready !== 'ready' ? 'Everyone is here. Waiting for encryption to be ready in this browser...' : 'Everyone is here. Start when ready!'}</p>
          </>
        ) : (
          <p className="text-xl text-cream/70">{missing > 0 ? `Waiting for ${missing} more player${missing === 1 ? '' : 's'}...` : `Waiting for ${room.names[room.host]} to start the game...`}</p>
        )}
        <button onClick={() => void store.leave()} disabled={!!busy} className="mt-2 text-xl text-cream/60 underline-offset-4 hover:text-lantern hover:underline">Leave room</button>
      </div>
    </div>
  )
}
