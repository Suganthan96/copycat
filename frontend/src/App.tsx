import { lazy, Suspense, useEffect, useState } from 'react'
import Landing from './pages/Landing'

// The game, the online page and the art previews are split into their own chunks, so the landing
// page never downloads Phaser.
const Game = lazy(() => import('./pages/Game'))
const Online = lazy(() => import('./pages/Online'))
const IsoPreview = lazy(() => import('./pages/IsoPreview'))

type Screen = 'landing' | 'bots' | 'players'

// ?play opens the bots game directly, ?online the online page, ?iso the art previews
function fromUrl(): Screen {
  const q = new URLSearchParams(window.location.search)
  return q.has('play') ? 'bots' : q.has('online') ? 'players' : 'landing'
}

export default function App() {
  if (new URLSearchParams(window.location.search).has('iso')) return <Suspense fallback={<Loading />}><IsoPreview /></Suspense>
  return <Shell />
}

function Shell() {
  const [screen, setScreen] = useState<Screen>(fromUrl)
  // keep the browser's back button working between the landing page and the game
  const go = (s: Screen) => {
    const url = s === 'bots' ? '?play' : s === 'players' ? '?online' : window.location.pathname
    window.history.pushState({ s }, '', url)
    window.scrollTo(0, 0)
    setScreen(s)
  }
  useEffect(() => {
    const onPop = () => setScreen(fromUrl())
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])

  return (
    <Suspense fallback={<Loading />}>
      {screen === 'bots' && <Game onExit={() => go('landing')} />}
      {screen === 'players' && <Online onBack={() => go('landing')} onBots={() => go('bots')} />}
      {screen === 'landing' && <Landing onPlayers={() => go('players')} onBots={() => go('bots')} />}
    </Suspense>
  )
}

function Loading() {
  return <div className="flex h-full items-center justify-center bg-night font-pixel text-xs text-lantern">LOADING THE VILLAGE...</div>
}
