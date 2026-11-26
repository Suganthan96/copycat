import { Header, Hero, Steps, Actions, Roles, FairPlay, UnderTheHood, ClosingBand, Footer } from '../landing/sections'

// The landing page. Layout, copy and visual rules come from the "Copycat - Landing Page Plan" doc.
// It loads no game code: Phaser and the map download only after a Play button is pressed.
export default function Landing({ onPlayers, onBots }: { onPlayers: () => void; onBots: () => void }) {
  return (
    <div className="min-h-full bg-night text-cream">
      <Header onPlayers={onPlayers} />
      <main>
        <Hero onPlayers={onPlayers} onBots={onBots} />
        <Steps />
        <Actions />
        <Roles />
        <FairPlay />
        <UnderTheHood />
        <ClosingBand onPlayers={onPlayers} onBots={onBots} />
      </main>
      <Footer />
    </div>
  )
}
