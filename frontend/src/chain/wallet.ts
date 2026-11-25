// Two wallets per player:
//  - your own (MetaMask): connects, and pays a little Sepolia ETH in once
//  - the game wallet: made in this browser from one signature of yours. It holds your seat and signs the
//    game's transactions and decryptions, so a game isn't fifty pop-ups. It only ever holds test ETH.
// The same signature gives the same game wallet again, and WITHDRAW sends what's left back to you.
import { createWalletClient, custom, keccak256, parseEther, type Address, type EIP1193Provider, type Hex } from 'viem'
import { sepolia } from 'viem/chains'
import { toSepolia, walletProvider } from './metamask'

export const FUND_AMOUNT = parseEther('0.02')
/** below this a game could run dry half-way */
export const LOW_BALANCE = parseEther('0.006')

const provider = () => walletProvider() as unknown as EIP1193Provider

/** ?p=2 gives this browser a second game wallet: lets one person open four tabs and try a whole game */
export const slotParam = () => {
  const p = new URLSearchParams(window.location.search).get('p')
  return p && /^[1-9]$/.test(p) ? p : '1'
}
/** the name you picked, per game wallet */
export const nameKey = () => `copycat.name${slotParam() === '1' ? '' : `.${slotParam()}`}`
const storeKey = (a: Address) => `copycat.gamewallet.${a.toLowerCase()}.${slotParam()}`

const mainClient = (account: Address) => createWalletClient({ account, chain: sepolia, transport: custom(provider()!) })

export function savedGameKey(main: Address): Hex | null {
  try { const k = localStorage.getItem(storeKey(main)); return k && /^0x[0-9a-f]{64}$/.test(k) ? k as Hex : null } catch { return null }
}

/** asks for one signature (free, not a transaction) and turns it into the game wallet's key */
export async function makeGameKey(main: Address): Promise<Hex> {
  const sig = await mainClient(main).signMessage({
    account: main,
    message: `Copycat: create my game wallet (${slotParam()})\n\nThis makes a small Sepolia test wallet inside this browser, used only to play Copycat. Only sign this on the Copycat site. It costs nothing and cannot move funds from your own wallet.`,
  })
  const key = keccak256(sig)
  try { localStorage.setItem(storeKey(main), key) } catch { /* private mode: asked again next time */ }
  return key
}

/** your wallet -> game wallet; returns the tx hash */
export async function fundGameWallet(main: Address, to: Address) {
  await toSepolia()
  return mainClient(main).sendTransaction({ account: main, to, value: FUND_AMOUNT })
}
