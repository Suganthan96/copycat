// wagmi + React Query + RainbowKit around the whole site, styled like the game
import '@rainbow-me/rainbowkit/styles.css'
import { RainbowKitProvider, darkTheme, useConnectModal } from '@rainbow-me/rainbowkit'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useEffect, useRef, type ReactNode } from 'react'
import { WagmiProvider } from 'wagmi'
import { sepolia } from 'wagmi/chains'
import { connectWindowClosed, setConnectOpener } from './mainWallet'
import { wagmiConfig } from './wagmi'

const queryClient = new QueryClient()
const theme = darkTheme({ accentColor: '#f59e0b', accentColorForeground: '#14102a', borderRadius: 'medium', overlayBlur: 'small' })
theme.colors.modalBackground = '#14102a'
theme.colors.modalBorder = 'rgba(243, 233, 210, 0.25)'

/** lets the lobby open the connect window, and tells it when the window closes */
function Bridge() {
  const { openConnectModal, connectModalOpen } = useConnectModal()
  const wasOpen = useRef(false)
  useEffect(() => { setConnectOpener(openConnectModal ?? null); return () => setConnectOpener(null) }, [openConnectModal])
  useEffect(() => {
    if (wasOpen.current && !connectModalOpen) window.setTimeout(connectWindowClosed, 400)
    wasOpen.current = connectModalOpen
  }, [connectModalOpen])
  return null
}

export default function WalletProviders({ children }: { children: ReactNode }) {
  return (
    <WagmiProvider config={wagmiConfig}>
      <QueryClientProvider client={queryClient}>
        <RainbowKitProvider theme={theme} initialChain={sepolia} modalSize="compact" appInfo={{ appName: 'Copycat' }}>
          <Bridge />
          {children}
        </RainbowKitProvider>
      </QueryClientProvider>
    </WagmiProvider>
  )
}
