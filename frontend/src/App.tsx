import { useState } from 'react'
import Landing from './pages/Landing'
import Game from './pages/Game'
import IsoPreview from './pages/IsoPreview'

export default function App() {
  if (new URLSearchParams(window.location.search).has('iso')) return <IsoPreview />
  return <Shell />
}

function Shell() {
  const [playing, setPlaying] = useState(
    () => new URLSearchParams(window.location.search).has('play'),
  )
  return playing ? <Game onExit={() => setPlaying(false)} /> : <Landing onPlay={() => setPlaying(true)} />
}
