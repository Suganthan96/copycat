// The player's own wallet (MetaMask first, any injected wallet otherwise). One shared connection for the
// whole site, with no dependencies, so the landing page can use it without loading any game code.

export type Hex = `0x${string}`
export interface Eip1193 {
  isMetaMask?: boolean
  request(args: { method: string; params?: unknown }): Promise<unknown>
  on?(ev: string, fn: (arg: never) => void): void
}
export interface WalletSnap {
  installed: boolean
  account: Hex | null
  sepolia: boolean            // the wallet is on the Sepolia network
  busy: boolean
  error: string | null
}

const SEPOLIA = '0xaa36a7'
const OFF_KEY = 'copycat.wallet.off'          // "disconnected here": don't reconnect by itself
export const INSTALL_URL = 'https://metamask.io/download/'

let provider: Eip1193 | null = null
let hooked: Eip1193 | null = null
let snap: WalletSnap = { installed: false, account: null, sepolia: false, busy: false, error: null }
const subs = new Set<() => void>()
const set = (p: Partial<WalletSnap>) => { snap = { ...snap, ...p }; subs.forEach(fn => fn()) }
export const subscribeWallet = (fn: () => void) => { subs.add(fn); return () => { subs.delete(fn) } }
export const getWallet = () => snap
export const walletProvider = () => provider

const off = () => { try { return localStorage.getItem(OFF_KEY) === '1' } catch { return false } }
const setOff = (v: boolean) => { try { if (v) localStorage.setItem(OFF_KEY, '1'); else localStorage.removeItem(OFF_KEY) } catch { /* private mode */ } }
const accountsOf = (a: unknown) => ((a as Hex[] | undefined)?.[0]?.toLowerCase() ?? null) as Hex | null

function use(p: Eip1193) {
  provider = p
  set({ installed: true })
  if (hooked !== p) {
    hooked = p
    p.on?.('accountsChanged', (a: never) => { if (provider === p) set({ account: off() ? null : accountsOf(a) }) })
    p.on?.('chainChanged', (c: never) => { if (provider === p) set({ sepolia: c === SEPOLIA }) })
  }
  void p.request({ method: 'eth_chainId' }).then(c => { if (provider === p) set({ sepolia: c === SEPOLIA }) }).catch(() => {})
  // already allowed on an earlier visit: no pop-up needed
  if (!off()) void p.request({ method: 'eth_accounts' }).then(a => { if (provider === p) set({ account: accountsOf(a) }) }).catch(() => {})
}

// With several wallet extensions installed they fight over window.ethereum; EIP-6963 lets us pick MetaMask.
if (typeof window !== 'undefined') {
  const injected = () => (window as unknown as { ethereum?: Eip1193 }).ethereum
  window.addEventListener('eip6963:announceProvider', e => {
    const { info, provider: p } = (e as CustomEvent<{ info: { rdns: string }; provider: Eip1193 }>).detail
    if (info.rdns === 'io.metamask' && provider !== p) use(p)
    else if (!provider && !injected()) use(p)
  })
  window.dispatchEvent(new Event('eip6963:requestProvider'))
  const first = injected()
  if (!provider && first) use(first)
  // MetaMask can inject a little late
  window.addEventListener('ethereum#initialized', () => { const p = injected(); if (!provider && p) use(p) }, { once: true })
}

function explain(e: unknown) {
  const x = e as { code?: number; message?: string }
  if (x.code === 4001) return 'You declined that in your wallet.'
  if (x.code === -32002) return 'MetaMask is already asking you. Open it to answer.'
  return (x.message ?? String(e)).slice(0, 160)
}
let errTimer = 0
export function showWalletError(e: unknown) {
  set({ error: explain(e) })
  clearTimeout(errTimer)
  errTimer = window.setTimeout(() => set({ error: null }), 5000)
}

export async function toSepolia() {
  if (!provider) throw new Error('No wallet found. Install MetaMask, then reload.')
  if (await provider.request({ method: 'eth_chainId' }) !== SEPOLIA) {
    try {
      await provider.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: SEPOLIA }] })
    } catch (e) {
      if ((e as { code?: number }).code !== 4902) throw e
      await provider.request({
        method: 'wallet_addEthereumChain',
        params: [{ chainId: SEPOLIA, chainName: 'Sepolia', nativeCurrency: { name: 'Sepolia Ether', symbol: 'ETH', decimals: 18 }, rpcUrls: ['https://ethereum-sepolia-rpc.publicnode.com'], blockExplorerUrls: ['https://sepolia.etherscan.io'] }],
      })
    }
  }
  set({ sepolia: true, error: null })
}

/** opens MetaMask; throws what the player should read */
export async function connectWallet(): Promise<Hex> {
  if (!provider) throw new Error('No wallet found. Install MetaMask, then reload.')
  if (snap.busy) throw new Error('MetaMask is already asking you. Open it to answer.')
  set({ busy: true, error: null })
  try {
    const account = accountsOf(await provider.request({ method: 'eth_requestAccounts' }))
    if (!account) throw new Error('Your wallet shared no account.')
    setOff(false)
    set({ account })
    await toSepolia().catch(showWalletError)       // connected anyway; the button offers the switch again
    return account
  } catch (e) {
    throw new Error(explain(e))
  } finally { set({ busy: false }) }
}

export async function disconnectWallet() {
  setOff(true)
  set({ account: null, error: null })
  // newer MetaMask versions also forget the site; others just ignore this
  await provider?.request({ method: 'wallet_revokePermissions', params: [{ eth_accounts: {} }] }).catch(() => {})
}
