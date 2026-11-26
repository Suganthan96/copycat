// The landing page sections, top to bottom (see the "Copycat - Landing Page Plan" doc).
import { useEffect, useState, type ReactNode } from 'react'
import {
  GITHUB, HERO_NAMES, heroSrc, PlayButtons, PrimaryButton, SectionTitle, Reveal, card, quietBorder,
  LockIcon, Keycap, MouseIcon, EyeIcon,
} from './ui'
import WalletButton from './WalletButton'

interface PlayProps { onPlayers: () => void; onBots: () => void }

// ---------------------------------------------------------------- header
export function Header({ onPlayers }: { onPlayers: () => void }) {
  const [solid, setSolid] = useState(false)
  useEffect(() => {
    const onScroll = () => setSolid(window.scrollY > 80)
    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])
  return (
    <header className={`fixed inset-x-0 top-0 z-30 transition-colors duration-300 ${solid ? 'border-b border-cream/10 bg-night2/95 backdrop-blur' : 'bg-transparent'}`}>
      <div className="mx-auto flex h-16 max-w-[1040px] items-center justify-between px-4">
        <a href="#top" className="flex items-center gap-3 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-lantern">
          <img src="/brand/logo-mark.svg" alt="" className="h-10 w-auto sm:h-12" draggable={false} />
          <img src="/brand/logo-word.svg?v=3" alt="Copycat" className="hidden h-4 w-auto sm:block sm:h-5" draggable={false} />
        </a>
        <nav className="flex items-center gap-3 text-xl sm:gap-6">
          <a href="#how" className="hidden text-cream/80 hover:text-lantern md:inline">How to play</a>
          <a href={GITHUB} target="_blank" rel="noreferrer" className="hidden text-cream/80 hover:text-lantern md:inline">GitHub</a>
          <WalletButton />
          <PrimaryButton onClick={onPlayers} small>PLAY</PrimaryButton>
        </nav>
      </div>
    </header>
  )
}

// ---------------------------------------------------------------- hero
export function Hero({ onPlayers, onBots }: PlayProps) {
  // every 4 s a different villager glitches - the game's hook, shown without words
  const [glitching, setGlitching] = useState<number | null>(null)
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    let last = -1
    const id = window.setInterval(() => {
      let next = Math.floor(Math.random() * 4)
      if (next === last) next = (next + 1) % 4
      last = next
      setGlitching(next)
      window.setTimeout(() => setGlitching(null), 650)
    }, 4000)
    return () => clearInterval(id)
  }, [])

  return (
    <section id="top" className="relative flex min-h-[100svh] items-center justify-center overflow-hidden px-4 pb-12 pt-24">
      {/* the real village, dimmed to dusk */}
      <div className="absolute inset-0" aria-hidden="true">
        <img src="/landing/village.webp" alt="" className="cc-drift h-full w-full object-cover" fetchPriority="high" />
        <div className="absolute inset-0 bg-night/70" />
        <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_center,transparent_30%,#14102a_85%)]" />
        <div className="absolute inset-x-0 bottom-0 h-40 bg-gradient-to-b from-transparent to-night" />
      </div>

      {/* the whole group (title, text, buttons, villagers) is centred on the screen */}
      <div className="relative z-10 flex max-w-[960px] flex-col items-center text-center">
        <h1 className="flex w-full justify-center">
          <img src="/brand/logo-word.svg?v=3" alt="Copycat" className="block h-9 w-auto drop-shadow-[0_6px_16px_rgba(0,0,0,0.6)] sm:h-12 md:h-14" draggable={false} />
        </h1>
        <p className="mt-5 max-w-[880px] text-balance text-2xl leading-7 text-cream/85">
          A four-player social deduction game where one of you is a clone, wearing another player's face. Bluff, challenge and vote to find the fake. Even the server doesn't know who it is.
        </p>

        <div className="mt-7 w-full sm:w-auto">
          <PlayButtons onPlayers={onPlayers} onBots={onBots} />
        </div>
        <p className="mt-3 text-lg text-cream/60">Try it with bots right now, no sign-up.</p>

        <div className="mt-8 flex items-end justify-center gap-4 sm:gap-8" role="img" aria-label="Four villagers: a mage, a knight, a ranger and a brawler.">
          {HERO_NAMES.map((name, i) => (
            <img
              key={name}
              src={heroSrc(i)}
              alt=""
              className={`h-16 w-auto select-none drop-shadow-[0_6px_10px_rgba(0,0,0,0.5)] sm:h-24 ${glitching === i ? 'cc-glitch' : ''}`}
              draggable={false}
            />
          ))}
        </div>
      </div>
    </section>
  )
}

// ---------------------------------------------------------------- how it works
const STEPS = [
  { n: 1, title: 'Get your secret role.', text: 'Three Crew, one Copycat. Only you can open your card.' },
  { n: 2, title: 'Copy and challenge.', text: 'The Copycat steals faces. The Crew test each other with secret questions.' },
  { n: 3, title: 'Vote at the well.', text: 'Sealed ballots after rounds 3 and 6. Catch the fake, or fool the village.' },
]

export function Steps() {
  return (
    <Reveal id="how" className="scroll-mt-20 px-4 py-[72px] md:py-[120px]">
      <div className="mx-auto max-w-[1040px]">
        <SectionTitle>HOW IT WORKS</SectionTitle>
        <ol className="grid gap-5 md:grid-cols-3">
          {STEPS.map(s => (
            <li key={s.n} className={`${card} ${quietBorder} p-6`}>
              <div className="mb-4 flex h-10 w-10 items-center justify-center rounded-md border-2 border-lantern font-pixel text-sm text-lantern">{s.n}</div>
              <h3 className="text-2xl text-cream">{s.title}</h3>
              <p className="mt-2 text-xl leading-7 text-cream/70">{s.text}</p>
            </li>
          ))}
        </ol>
      </div>
    </Reveal>
  )
}

// ---------------------------------------------------------------- player actions
const ACTIONS = [
  {
    name: 'MOVE', who: 'Everyone',
    keys: <span className="grid grid-cols-3 gap-1"><span /><Keycap>W</Keycap><span /><Keycap>A</Keycap><Keycap>S</Keycap><Keycap>D</Keycap></span>,
    text: 'Walk the village in 8 directions. Press two keys to go diagonally.',
  },
  { name: 'CHALLENGE', who: 'Everyone, once (win it back at a station)', keys: <Keycap>C</Keycap>, lock: true, text: 'Next to someone, ask them one secret trait. They answer, the Copycat has to bluff, and only you see MATCH or MISMATCH.' },
  { name: 'STATIONS', who: 'Everyone, one per round, not the same twice in a row', keys: <Keycap>F</Keycap>, text: 'Shoot your Rune at the archery range, pour your Colour into the cauldron, ring the bell your Number. HIT or MISS shows over your head for all to see.' },
  { name: 'COPY', who: 'Copycat only, unlimited', keys: <Keycap>E</Keycap>, copycat: true, text: 'Take their face and learn one of their traits. The lanterns go out and everyone is scattered.' },
  { name: 'SPOT THE GLITCH', who: 'Everyone', keys: <EyeIcon />, text: 'At the end of each round the Copycat flickers half the time. No marker stays behind.' },
  { name: 'VOTE', who: 'Everyone', keys: <MouseIcon />, lock: true, text: 'At the meetings after rounds 3 and 6, send someone away or skip. Ballots stay sealed.' },
]

export function Actions() {
  return (
    <Reveal className="px-4 pb-[72px] md:pb-[120px]">
      <div className="mx-auto max-w-[1040px]">
        <SectionTitle>WHAT YOU CAN DO</SectionTitle>
        <ul className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {ACTIONS.map(a => (
            <li key={a.name} className={`${card} flex flex-col p-6 ${a.copycat ? 'border-copycat/50' : quietBorder}`}>
              <div className="flex min-h-[84px] items-center">{a.keys}</div>
              <div className="mt-4 flex flex-wrap items-center gap-2">
                <h3 className={`font-pixel text-[11px] leading-5 ${a.copycat ? 'text-copycat' : 'text-cream'}`}>{a.name}</h3>
                {a.lock && <span className="flex items-center gap-1 text-lg text-cipher"><LockIcon className="h-3.5 w-3.5" />private</span>}
                {a.copycat && <span className="rounded border border-copycat/60 px-1.5 text-lg leading-6 text-copycat">Copycat only</span>}
              </div>
              <p className="mt-2 text-xl leading-7 text-cream/75">{a.text}</p>
              <p className="mt-auto pt-3 text-lg text-cream/45">{a.who}</p>
            </li>
          ))}
        </ul>
      </div>
    </Reveal>
  )
}

// ---------------------------------------------------------------- roles
export function Roles() {
  return (
    <Reveal className="px-4 pb-[72px] md:pb-[120px]">
      <div className="mx-auto max-w-[1040px]">
        <SectionTitle>PICK A SIDE, OR LET FATE PICK</SectionTitle>
        <div className="grid gap-5 md:grid-cols-2">
          <article className={`${card} flex items-center gap-6 border-cipher/40 p-6`}>
            <div className="flex shrink-0 -space-x-3" aria-hidden="true">
              {[0, 1, 2].map(i => <img key={i} src={heroSrc(i)} alt="" className="h-16 w-auto sm:h-20" />)}
            </div>
            <div>
              <h3 className="font-pixel text-xs text-cipher">CREW</h3>
              <p className="mt-3 text-xl leading-7 text-cream/80">Watch for look-alikes and glitches. Use your one challenge well. Vote the fake out.</p>
            </div>
          </article>
          <article className={`${card} flex items-center gap-6 border-copycat/50 p-6`}>
            <img src={heroSrc(3)} alt="" aria-hidden="true" className="cc-glitch-loop h-20 w-auto shrink-0" />
            <div>
              <h3 className="font-pixel text-xs text-copycat">COPYCAT</h3>
              <p className="mt-3 text-xl leading-7 text-cream/80">Copy any face, as often as you like. Bluff your answers. Get an innocent sent away.</p>
            </div>
          </article>
        </div>
      </div>
    </Reveal>
  )
}

// ---------------------------------------------------------------- fair play
const FAIR = [
  { title: 'No dealer.', text: 'The Copycat is picked by encrypted randomness.' },
  { title: 'Sealed votes.', text: 'Ballots are counted while still encrypted. Only the result opens.' },
  { title: 'Check it after.', text: 'Every role, copy and vote is revealed at the end.' },
]

export function FairPlay() {
  return (
    <Reveal className="px-4 pb-[72px] md:pb-[120px]">
      <div className={`mx-auto max-w-[1040px] ${card} border-cipher/30 px-6 py-10 md:px-12`}>
        <SectionTitle>NOBODY CAN PEEK</SectionTitle>
        <ul className="grid gap-8 md:grid-cols-3">
          {FAIR.map(f => (
            <li key={f.title} className="flex gap-3">
              <LockIcon className="mt-1.5 h-5 w-5 shrink-0 text-cipher" />
              <p className="text-xl leading-7 text-cream/80"><b className="font-normal text-cream">{f.title}</b> {f.text}</p>
            </li>
          ))}
        </ul>
        <p className="mt-8 text-center text-lg text-cream/50">Built on Zama FHEVM.</p>
      </div>
    </Reveal>
  )
}

// ---------------------------------------------------------------- under the hood: Zama + the game wallet
const art = (name: string) => `/landing/${name}.png`
const ZAMA = [
  { img: art('hero-0'), title: 'Secret roles', text: 'Only you can open yours' },
  { img: art('hero-3'), title: 'Copies', text: 'Nobody sees who copied', glitch: true },
  { img: art('prop-archery'), title: 'Stations', text: 'Only HIT or MISS shows' },
  { img: art('hero-1'), title: 'Challenges', text: 'Only the asker sees the answer' },
  { img: art('prop-well'), title: 'Votes', text: 'Counted while sealed' },
  { img: art('prop-chest'), title: 'Stakes', text: 'Encrypted chips and pot' },
]

function WalletIcon() {
  return (
    <svg viewBox="0 0 16 16" className="h-10 w-10" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
      <path d="M2 4h11v9H2zM2 4l8-2v2M10 8h4v2h-4z" />
    </svg>
  )
}

function FlowArrow({ label }: { label: string }) {
  return (
    <div className="flex shrink-0 flex-col items-center justify-center gap-1 px-1 text-center sm:w-28">
      <span className="text-base leading-5 text-lantern">{label}</span>
      <span className="font-pixel text-sm text-lantern/70" aria-hidden="true"><span className="sm:hidden">&darr;</span><span className="hidden sm:inline">&rarr;</span></span>
    </div>
  )
}

function FlowNode({ icon, title, text }: { icon: ReactNode; title: string; text: string }) {
  return (
    <div className="flex flex-1 flex-col items-center text-center">
      <div className="flex h-16 items-end justify-center">{icon}</div>
      <h4 className="mt-2 font-pixel text-[10px] leading-5 text-cream">{title}</h4>
      <p className="text-lg leading-6 text-cream/60">{text}</p>
    </div>
  )
}

export function UnderTheHood() {
  return (
    <Reveal id="zama" className="scroll-mt-20 px-4 pb-[72px] md:pb-[120px]">
      <div className="mx-auto max-w-[1040px]">
        <SectionTitle kicker="Built on Zama FHEVM">UNDER THE HOOD</SectionTitle>

        <h3 className="mb-4 text-center font-pixel text-[11px] leading-5 text-cipher">ENCRYPTED WITH ZAMA</h3>
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          {ZAMA.map(z => (
            <li key={z.title} className={`${card} relative flex flex-col items-center border-cipher/25 px-3 pb-4 pt-5 text-center`}>
              <LockIcon className="absolute right-2.5 top-2.5 h-3.5 w-3.5 text-cipher" />
              <img src={z.img} alt="" aria-hidden="true" className={`h-14 w-auto object-contain ${z.glitch ? 'cc-glitch-loop' : ''}`} />
              <h4 className="mt-3 font-pixel text-[10px] leading-5 text-cream">{z.title}</h4>
              <p className="mt-1 text-lg leading-5 text-cream/60">{z.text}</p>
            </li>
          ))}
        </ul>

        <div className={`${card} mt-5 border-lantern/30 px-5 py-6 md:px-8`}>
          <h3 className="mb-5 text-center font-pixel text-[11px] leading-5 text-lantern">YOUR GAME WALLET</h3>
          <div className="flex flex-col items-stretch gap-3 sm:flex-row sm:items-start">
            <FlowNode icon={<span className="text-cipher"><WalletIcon /></span>} title="YOUR WALLET" text="MetaMask, Rabby, any wallet" />
            <FlowArrow label="sign once, free" />
            <FlowNode icon={<img src={art('hero-2')} alt="" aria-hidden="true" className="h-16 w-auto" />} title="GAME WALLET" text="A burner made in this browser" />
            <FlowArrow label="top up once" />
            <FlowNode icon={<span className="flex items-end gap-1"><img src={art('prop-bell')} alt="" aria-hidden="true" className="h-14 w-auto" /><img src={art('prop-cauldron')} alt="" aria-hidden="true" className="h-11 w-auto" /></span>} title="PLAYS FOR YOU" text="Pays every move, no pop-ups" />
          </div>
          <p className="mt-5 text-center text-lg text-cream/45">Top up 0.02 Sepolia test ETH once. Same signature, same game wallet. Withdraw what's left any time.</p>
        </div>
      </div>
    </Reveal>
  )
}

// ---------------------------------------------------------------- closing band + footer
export function ClosingBand({ onPlayers, onBots }: PlayProps) {
  return (
    <Reveal className="px-4 pb-[72px] md:pb-[120px]">
      <div className="mx-auto flex max-w-[1040px] flex-col items-center text-center">
        <h2 className="font-pixel text-base leading-8 text-cream md:text-xl">READY TO FIND THE FAKE?</h2>
        <div className="mt-8 w-full sm:w-auto"><PlayButtons onPlayers={onPlayers} onBots={onBots} /></div>
      </div>
    </Reveal>
  )
}

export function Footer() {
  return (
    <footer className="border-t border-cream/10 px-4 py-8">
      <div className="mx-auto flex max-w-[1040px] flex-col items-center justify-between gap-3 text-lg text-cream/50 sm:flex-row">
        <span>Made for the Zama Season 5 hackathon</span>
        <span className="flex gap-6">
          <a href="#how" className="hover:text-lantern sm:hidden">How to play</a>
          <a href={`${GITHUB}/blob/main/frontend/CREDITS.md`} target="_blank" rel="noreferrer" className="hover:text-lantern">Art credits</a>
          <a href={GITHUB} target="_blank" rel="noreferrer" className="hover:text-lantern">GitHub</a>
        </span>
      </div>
    </footer>
  )
}
