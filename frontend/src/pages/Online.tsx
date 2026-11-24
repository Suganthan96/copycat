// "Play with players" for now: online rooms are being finished (server + client are in place,
// the lobby and live map are next). Until then this page says so honestly and offers the bots.
export default function Online({ onBack, onBots }: { onBack: () => void; onBots: () => void }) {
  return (
    <main className="flex min-h-full flex-col items-center justify-center gap-6 bg-night px-4 text-center text-cream">
      <h1 className="font-pixel text-base leading-8 text-lantern md:text-xl">ONLINE ROOMS ARE ALMOST READY</h1>
      <p className="max-w-md text-2xl leading-8 text-cream/80">
        Soon you'll create a room, share its 4-letter code with three friends and play together.
        Until then, try a full game against three bots.
      </p>
      <div className="flex flex-col gap-3 sm:flex-row">
        <button onClick={onBots} className="min-h-[48px] rounded-lg border-2 border-lantern bg-lantern px-6 font-pixel text-[11px] text-night hover:bg-amber-400">PLAY WITH BOTS</button>
        <button onClick={onBack} className="min-h-[48px] rounded-lg border-2 border-cream/40 px-6 font-pixel text-[11px] text-cream hover:border-lantern hover:text-lantern">BACK</button>
      </div>
    </main>
  )
}
