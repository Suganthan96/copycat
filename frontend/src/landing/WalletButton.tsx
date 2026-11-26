// CONNECT WALLET (RainbowKit's window: MetaMask, Rabby, Coinbase, WalletConnect...) -> your address, which
// opens RainbowKit's account window (copy, explorer, disconnect). Used in the landing header and the lobby.
import { ConnectButton } from '@rainbow-me/rainbowkit'

const base =
  'inline-flex h-[40px] items-center gap-2 whitespace-nowrap rounded-xl border-2 px-3 font-pixel text-[10px] leading-none transition-colors ' +
  'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-lantern disabled:opacity-60'
const quiet = `${base} border-cipher/60 bg-night/60 text-cipher hover:border-cipher hover:bg-night`

export default function WalletButton() {
  return (
    <ConnectButton.Custom>
      {({ account, chain, mounted, openConnectModal, openChainModal, openAccountModal, connectModalOpen }) => {
        if (!mounted) return <span className={`${quiet} invisible`} aria-hidden="true"><WalletIcon />CONNECT WALLET</span>
        if (!account) {
          return (
            <button type="button" disabled={connectModalOpen} onClick={openConnectModal} className={quiet}>
              <WalletIcon /><span>CONNECT<span className="hidden sm:inline"> WALLET</span></span>
            </button>
          )
        }
        if (chain?.unsupported) {
          return (
            <button type="button" onClick={openChainModal} className={`${base} border-red-400 bg-night/60 text-red-300 hover:bg-night`}>
              <span>SWITCH<span className="hidden sm:inline"> TO SEPOLIA</span></span>
            </button>
          )
        }
        return (
          <button type="button" onClick={openAccountModal} className={quiet} aria-label={`Your wallet ${account.address}`}>
            <span className="h-2 w-2 rounded-full bg-green-400" aria-hidden="true" />
            {account.displayName}
          </button>
        )
      }}
    </ConnectButton.Custom>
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
