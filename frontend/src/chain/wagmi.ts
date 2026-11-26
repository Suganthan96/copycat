// The wallet connection: wagmi does the work, RainbowKit draws the "connect a wallet" window.
// Set VITE_WALLETCONNECT_PROJECT_ID (free at cloud.reown.com) to add phone wallets and QR codes through
// WalletConnect. Without it the window lists the wallets installed in this browser.
import { connectorsForWallets, getDefaultConfig } from '@rainbow-me/rainbowkit'
import { coinbaseWallet, injectedWallet, rabbyWallet } from '@rainbow-me/rainbowkit/wallets'
import { createConfig, http } from 'wagmi'
import { sepolia } from 'wagmi/chains'
import { RPC_URL } from './config'

const projectId = (import.meta.env.VITE_WALLETCONNECT_PROJECT_ID as string | undefined)?.trim()
export const hasWalletConnect = !!projectId
const appName = 'Copycat'
const transports = { [sepolia.id]: http(RPC_URL) }

export const wagmiConfig = projectId
  ? getDefaultConfig({ appName, projectId, chains: [sepolia], transports })
  : createConfig({
      chains: [sepolia],
      transports,
      // installed wallets also announce themselves (EIP-6963), so MetaMask and others show up by name
      connectors: connectorsForWallets([{ groupName: 'Installed', wallets: [injectedWallet, rabbyWallet, coinbaseWallet] }], { appName, projectId: 'none' }),
    })
