// CONNECT WALLET -> your address, with a small menu (copy, explorer, disconnect). Used in the landing
// header and the online lobby.
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { INSTALL_URL, connectWallet, disconnectWallet, getWallet, showWalletError, subscribeWallet, toSepolia } from '../chain/metamask'
import { copyText } from '../clipboard'

const base =
  'inline-flex h-[40px] items-center gap-2 whitespace-nowrap rounded-xl border-2 px-3 font-pixel text-[10px] leading-none transition-colors ' +
  'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-lantern disabled:opacity-60'
const quiet = `${base} border-cipher/60 bg-night/60 text-cipher hover:border-cipher hover:bg-night`

export default function WalletButton() {
  const w = useSyncExternalStore(subscribeWallet, getWallet)
  const [open, setOpen] = useState(false)
  const [copied, setCopied] = useState(false)
  const box = useRef<HTMLDivElement>(null)

  useEffect(() => { if (!w.account) setOpen(false) }, [w.account])
  useEffect(() => {
    if (!open) return
    const away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false) }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    window.addEventListener('pointerdown', away)
    window.addEventListener('keydown', esc)
    return () => { window.removeEventListener('pointerdown', away); window.removeEventListener('keydown', esc) }
  }, [open])

  const copy = async () => {
    if (!await copyText(w.account!)) return
    setCopied(true)
    window.setTimeout(() => setCopied(false), 1500)
  }
  const item = 'block w-full rounded px-3 py-2 text-left text-xl leading-6 text-cream/85 hover:bg-cream/10 hover:text-lantern'

  return (
    <div ref={box} className="relative">
      {!w.installed ? (
        <a href={INSTALL_URL} target="_blank" rel="noreferrer" className={quiet}><WalletIcon /><span><span className="hidden sm:inline">INSTALL </span>METAMASK</span></a>
      ) : !w.account ? (
        <button type="button" disabled={w.busy} onClick={() => void connectWallet().catch(showWalletError)} className={quiet}>
          <WalletIcon />{w.busy ? 'CHECK WALLET...' : <span>CONNECT<span className="hidden sm:inline"> WALLET</span></span>}
        </button>
      ) : !w.sepolia ? (
        <button type="button" onClick={() => void toSepolia().catch(showWalletError)} className={`${base} border-red-400 bg-night/60 text-red-300 hover:bg-night`}>
          <span>SWITCH<span className="hidden sm:inline"> TO SEPOLIA</span></span>
        </button>
      ) : (
        <button type="button" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)} className={quiet}>
          <span className="h-2 w-2 rounded-full bg-green-400" aria-hidden="true" />
          {w.account.slice(0, 6)}...{w.account.slice(-4)}
        </button>
      )}

      {open && w.account && w.sepolia && (
        <div role="menu" className="absolute right-0 top-12 z-40 w-56 rounded-xl border-2 border-cream/25 bg-night p-2 shadow-2xl">
          <div className="px-3 pb-2 pt-1 text-lg leading-5 text-cream/50">Connected on Sepolia</div>
          <button role="menuitem" type="button" className={item} onClick={() => void copy()}>{copied ? 'Copied ✓' : 'Copy address'}</button>
          <a role="menuitem" className={item} href={`https://sepolia.etherscan.io/address/${w.account}`} target="_blank" rel="noreferrer">View on Etherscan</a>
          <button role="menuitem" type="button" className={item} onClick={() => { setOpen(false); void disconnectWallet() }}>Disconnect</button>
        </div>
      )}
      {w.error && !(open && w.sepolia) && (
        <div role="alert" className="absolute right-0 top-12 z-40 w-64 rounded-lg border-2 border-red-400 bg-night px-3 py-2 text-lg leading-5 text-red-300 shadow-2xl">{w.error}</div>
      )}
    </div>
  )
}

/** a plain wallet icon */
function WalletIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <path d="M2 4h11v9H2zM2 4l8-2v2M10 8h4v2h-4z" />
    </svg>
  )
}
