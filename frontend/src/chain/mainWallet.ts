// The player's own wallet, connected through RainbowKit + wagmi (see wagmi.ts and WalletProviders.tsx).
// Code outside React (the lobby, the game wallet) reads it through this small store.
import { disconnect, getAccount, getWalletClient, switchChain, watchAccount } from 'wagmi/actions'
import { sepolia } from 'wagmi/chains'
import { wagmiConfig } from './wagmi'

export type Hex = `0x${string}`
export interface WalletSnap {
  account: Hex | null
  sepolia: boolean            // the wallet is on the Sepolia network
}

const read = (): WalletSnap => {
  const a = getAccount(wagmiConfig)
  return { account: a.address ? (a.address.toLowerCase() as Hex) : null, sepolia: a.chainId === sepolia.id }
}
let snap = read()
const subs = new Set<() => void>()
export const subscribeWallet = (fn: () => void) => { subs.add(fn); return () => { subs.delete(fn) } }
export const getWallet = () => snap

// RainbowKit's window can only be opened from React: WalletProviders registers the opener here
let opener: (() => void) | null = null
let waiting: { resolve: (a: Hex) => void; reject: (e: Error) => void } | null = null
export const setConnectOpener = (fn: (() => void) | null) => { opener = fn }
/** the connect window closed: if no wallet came out of it, the caller hears why */
export function connectWindowClosed() {
  if (waiting && !snap.account) { waiting.reject(new Error('No wallet was connected.')); waiting = null }
}

watchAccount(wagmiConfig, {
  onChange() {
    const next = read()
    if (next.account === snap.account && next.sepolia === snap.sepolia) return
    snap = next
    if (snap.account && waiting) { waiting.resolve(snap.account); waiting = null }
    subs.forEach(fn => fn())
  },
})

export function explain(e: unknown) {
  const x = e as { code?: number; name?: string; shortMessage?: string; message?: string; cause?: { code?: number } }
  if (x.code === 4001 || x.cause?.code === 4001 || x.name === 'UserRejectedRequestError') return 'You declined that in your wallet.'
  if (x.code === -32002 || x.cause?.code === -32002) return 'Your wallet is already asking you. Open it to answer.'
  return (x.shortMessage ?? x.message ?? String(e)).slice(0, 160)
}

/** opens the connect window; resolves with the account, throws what the player should read */
export function connectWallet(): Promise<Hex> {
  if (snap.account) return Promise.resolve(snap.account)
  if (!opener) return Promise.reject(new Error('The wallet window is still loading. Try again in a moment.'))
  waiting?.reject(new Error('No wallet was connected.'))
  return new Promise((resolve, reject) => { waiting = { resolve, reject }; opener!() })
}

export async function toSepolia() {
  if (getAccount(wagmiConfig).chainId === sepolia.id) return
  try { await switchChain(wagmiConfig, { chainId: sepolia.id }) } catch (e) { throw new Error(explain(e)) }
}

export async function disconnectWallet() { await disconnect(wagmiConfig) }

/** a viem wallet client for your own wallet, on Sepolia */
export async function mainClient(account: Hex) {
  await toSepolia()
  return getWalletClient(wagmiConfig, { account, chainId: sepolia.id })
}
