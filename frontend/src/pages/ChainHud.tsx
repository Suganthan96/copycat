// The onchain part of the HUD: what is queued for this round, the SEAL button, the Copycat's bluffs,
// and what is happening on Sepolia.
import { useState, useSyncExternalStore } from 'react'
import type { ChainMatch } from '../chain/ChainMatch'
import { EXPLORER } from '../chain/config'
import { ACTIVITIES } from '../game/activities'
import { HEROES } from '../game/characters'
import { SLOTS, STATIONS, VALUES } from '../game/match'

export default function ChainHud({ match }: { match: ChainMatch }) {
  const st = useSyncExternalStore(match.subscribe, match.getSnapshot)
  const [open, setOpen] = useState(false)
  const c = st.net!.chain
  if (st.phase === 'over') return null
  const me = st.players[st.me]
  const nothing = c.copy === null && !c.challenge && c.stations.every(s => s === null)
  const box = 'rounded border-2 border-cream/30 bg-night/85 backdrop-blur-sm'

  return (
    <>
      <div className="pointer-events-none absolute inset-x-0 top-14 z-20 flex flex-col items-center gap-2 px-3">
        {c.status && st.phase !== 'intro' && !st.modal && (
          <div role="status" className={`${box} max-w-[min(92vw,460px)] px-3 py-1 text-center text-base leading-5 ${c.working ? 'border-cipher/60 text-cipher' : 'text-cream/80'}`}>
            {c.working && <span className="mr-2 inline-block animate-spin">◌</span>}{c.status}
          </div>
        )}
        {c.error && <div role="alert" className="max-w-[min(92vw,460px)] rounded border-2 border-red-400 bg-night/95 px-3 py-1 text-center text-base leading-5 text-red-300">{c.error}</div>}
      </div>

      {st.phase === 'play' && !st.modal && (
        <div className={`absolute bottom-36 left-3 w-60 ${box} p-3 text-base leading-5 sm:bottom-3`}>
          <div className="font-pixel text-[10px] text-cream/60">{c.sealed ? '🔒 SEALED THIS ROUND' : 'QUEUED THIS ROUND'}</div>
          <div className="mt-2">
            {nothing && <div className="text-cream/60">Nothing yet. Empty rounds are sealed too.</div>}
            {c.copy !== null && <div className="text-purple-300">Copy a {HEROES[st.players[c.copy].look].name}</div>}
            {c.challenge && <div className="text-cipher">Challenge a {HEROES[st.players[c.challenge.target].look].name}: {SLOTS[c.challenge.slot]}</div>}
            {c.stations.map((v, k) => v !== null && <div key={k} className="text-lantern">{ACTIVITIES[STATIONS[k]].name}: {VALUES[k][v]}</div>)}
          </div>
          {me.isCopycat && !c.sealed && (
            <div className="mt-2 grid grid-cols-3 gap-1 border-t border-cream/20 pt-2">
              <div className="col-span-3 text-cream/70">If challenged, you answer:</div>
              {SLOTS.map((s, k) => (
                <label key={s} className="flex min-w-0 flex-col">
                  <span className="text-sm leading-4 text-cream/60">{s}{me.known[k] !== null && <span className="text-green-300"> ✓</span>}</span>
                  <select
                    value={c.bluff[k]}
                    onChange={e => { match.setBluff(k, Number(e.target.value)); e.target.blur() }}
                    className="w-full min-w-0 rounded border border-purple-300/60 bg-night text-sm text-purple-200"
                  >
                    {VALUES[k].map((v, i) => <option key={v} value={i}>{v}</option>)}
                  </select>
                </label>
              ))}
            </div>
          )}
          {!c.sealed && (
            <button onClick={e => { void match.seal(); e.currentTarget.blur() }} className="cc-btn cc-btn--game cc-btn--primary mt-3 w-full border-2 border-lantern bg-lantern font-pixel text-[10px] text-night hover:bg-amber-400">
              🔒 SEAL MY ROUND
            </button>
          )}
        </div>
      )}

      {c.txs.length > 0 && (
        <div className="absolute bottom-3 right-3 z-20 hidden text-base md:block">
          {open && (
            <div className={`${box} mb-2 p-3`}>
              {c.txs.map(t => <a key={t.hash} href={`${EXPLORER}/tx/${t.hash}`} target="_blank" rel="noreferrer" className="block text-cipher underline hover:text-lantern">{t.label} ↗</a>)}
            </div>
          )}
          <button onClick={() => setOpen(!open)} className={`${box} float-right px-3 py-1 text-cream/70 hover:border-lantern hover:text-lantern`}>{open ? 'Hide' : 'My transactions'}</button>
        </div>
      )}
    </>
  )
}
