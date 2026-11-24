// Small building blocks shared by the landing sections.
import { useEffect, useRef, useState, type ReactNode } from 'react'

export const GITHUB = 'https://github.com/Suganthan96/copycat'
export const HERO_NAMES = ['mage', 'knight', 'ranger', 'brawler']
export const heroSrc = (i: number) => `/landing/hero-${i}.png`

// Landing buttons. The look and press mechanics (arrow icon box, inset glow, hover lift, press)
// are adapted from:
// From Uiverse.io by d4niz - https://uiverse.io/d4niz/good-octopus-19
// MIT License, Copyright (c) d4niz (d4niz)
// The styles are the scoped .cc-btn classes in index.css; colours stay the landing page's own.
const btnBase =
  'cc-btn border-2 font-pixel text-[11px] leading-5 ' +
  'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-lantern ' +
  'disabled:pointer-events-none disabled:opacity-40'

export function ArrowIcon() {
  return (
    <span className="cc-btn__icon" aria-hidden="true">
      <svg height="24" width="24" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">
        <path d="M0 0h24v24H0z" fill="none" />
        <path d="M16.172 11l-5.364-5.364 1.414-1.414L20 12l-7.778 7.778-1.414-1.414L16.172 13H4v-2z" fill="currentColor" />
      </svg>
    </span>
  )
}

interface BtnProps { children: ReactNode; onClick: () => void; className?: string; small?: boolean; disabled?: boolean }

export function PrimaryButton({ children, onClick, className = '', small, disabled }: BtnProps) {
  return (
    <button onClick={onClick} disabled={disabled} className={`${btnBase} cc-btn--primary ${small ? 'cc-btn--sm text-[10px]' : ''} border-lantern bg-lantern text-night hover:bg-amber-400 ${className}`}>
      {children}
      <ArrowIcon />
    </button>
  )
}

export function SecondaryButton({ children, onClick, className = '', small, disabled }: BtnProps) {
  return (
    <button onClick={onClick} disabled={disabled} className={`${btnBase} cc-btn--secondary ${small ? 'cc-btn--sm text-[10px]' : ''} border-cream/40 bg-night/40 text-cream hover:border-lantern hover:text-lantern ${className}`}>
      {children}
      <ArrowIcon />
    </button>
  )
}

/** the two Play buttons, used in the hero and again in the closing band */
export function PlayButtons({ onPlayers, onBots }: { onPlayers: () => void; onBots: () => void }) {
  return (
    <div className="flex w-full flex-col items-stretch gap-3 sm:w-auto sm:flex-row sm:items-center sm:justify-center">
      <PrimaryButton onClick={onPlayers}>PLAY WITH PLAYERS</PrimaryButton>
      <SecondaryButton onClick={onBots}>PLAY WITH BOTS</SecondaryButton>
    </div>
  )
}

export function SectionTitle({ children, kicker }: { children: ReactNode; kicker?: string }) {
  return (
    <div className="mb-10 text-center">
      {kicker && <div className="mb-3 text-xl text-cream/55">{kicker}</div>}
      <h2 className="font-pixel text-sm leading-7 text-lantern md:text-base">{children}</h2>
    </div>
  )
}

/** fades its children up once, the first time they scroll into view */
export function Reveal({ children, className = '', as: Tag = 'section', id }: { children: ReactNode; className?: string; as?: 'section' | 'div' | 'footer'; id?: string }) {
  const ref = useRef<HTMLElement>(null)
  const [shown, setShown] = useState(false)
  useEffect(() => {
    const el = ref.current
    if (!el || shown) return
    if (!('IntersectionObserver' in window)) { setShown(true); return }
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) { setShown(true); io.disconnect() } }, { threshold: 0.15 })
    io.observe(el)
    return () => io.disconnect()
  }, [shown])
  return <Tag ref={ref as never} id={id} className={`cc-reveal ${shown ? 'cc-in' : ''} ${className}`}>{children}</Tag>
}

/** a card; pass its border colour (default cream/15) so two border colours never fight */
export const card = 'rounded-lg border-2 bg-night2/80'
export const quietBorder = 'border-cream/15'

// ---------------------------------------------------------------- icons (inline, so nothing extra loads)
export function LockIcon({ className = 'h-4 w-4' }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" className={className} aria-hidden="true" fill="currentColor">
      <path d="M5 7V5a3 3 0 0 1 6 0v2h1v7H4V7h1Zm2 0h2V5a1 1 0 0 0-2 0v2Z" shapeRendering="crispEdges" />
    </svg>
  )
}

export function Keycap({ children, wide }: { children: ReactNode; wide?: boolean }) {
  return (
    <kbd className={`inline-flex h-9 ${wide ? 'px-3' : 'w-9'} items-center justify-center rounded-md border-2 border-b-4 border-cream/50 bg-night font-pixel text-[11px] text-cream`}>
      {children}
    </kbd>
  )
}

export function MouseIcon() {
  return (
    <span className="inline-flex h-9 items-center gap-2" aria-hidden="true">
      <svg viewBox="0 0 16 24" className="h-8 w-6 text-cream" fill="none" stroke="currentColor" strokeWidth="2">
        <rect x="2" y="2" width="12" height="20" rx="6" />
        <path d="M8 2v7" />
      </svg>
      <span className="font-pixel text-[10px] text-cream/70">CLICK</span>
    </span>
  )
}

export function EyeIcon() {
  return (
    <svg viewBox="0 0 24 16" className="h-8 w-10 text-copycat" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M1 8s4-6 11-6 11 6 11 6-4 6-11 6S1 8 1 8Z" />
      <circle cx="12" cy="8" r="3" fill="currentColor" />
    </svg>
  )
}
