// Placeholder landing page. The real one will be designed later.
export default function Landing({ onPlay }: { onPlay: () => void }) {
  return (
    <main className="flex h-full flex-col items-center justify-center gap-6 bg-night px-4 text-center">
      <h1 className="font-pixel text-3xl text-lantern md:text-5xl">COPYCAT</h1>
      <p className="max-w-md text-2xl text-cream">Someone here is wearing a stolen face.</p>
      <p className="text-xl text-cipher">🔒 Roles, votes and stakes are encrypted onchain</p>
      <button
        onClick={onPlay}
        className="rounded border-4 border-lantern bg-night px-6 py-3 font-pixel text-sm text-lantern hover:bg-lantern hover:text-night"
      >
        ENTER THE VILLAGE
      </button>
    </main>
  )
}
