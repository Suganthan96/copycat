// Plays the game's sounds by watching the match: each change of state (a modal opening, a round starting,
// the clock running out...) maps to one sound. Footsteps and the blackout are played by the map (IsoScene),
// because they follow its animations.
import { useEffect, useRef } from 'react'
import type { MatchLike, MatchState } from './match'
import { play, preloadSounds } from './sound'

export function useGameSounds(match: MatchLike, st: MatchState) {
  const prev = useRef<MatchState | null>(null)

  useEffect(() => {
    preloadSounds()
    const offs = [match.on('glitch', () => play('glitch', 0.9))]
    return () => offs.forEach(off => off())
  }, [match])

  useEffect(() => {
    const p = prev.current
    prev.current = st
    if (!p) return
    const me = st.players[st.me]
    const m = st.modal, pm = p.modal
    const later = (fn: () => void, ms: number) => window.setTimeout(fn, ms)

    // ---- the deal
    if (m?.kind === 'intro' && pm?.kind === 'intro' && m.revealed && !pm.revealed) {
      play('reveal')
      if (me.isCopycat) later(() => play('revealCopycat', 0.8), 250)
    }

    // ---- a round begins (after the intro, or after a meeting with nobody sent away)
    if (st.phase === 'play' && (p.phase !== 'play' || st.round !== p.round)) play('roundStart', 0.7)

    // ---- the clock: a tick each of the last 5 seconds
    if (st.phase === 'play' && !m && st.timeLeft !== p.timeLeft && st.timeLeft > 0 && st.timeLeft <= 5) {
      play('tick', 0.5 + (5 - st.timeLeft) * 0.1, 1 + (5 - st.timeLeft) * 0.05)
    }

    // ---- someone stepped into reach
    if (st.phase === 'play' && st.reach !== null && st.reach !== p.reach && !m) play('reach', 0.35)

    // ---- modals opening / closing
    const opened = m?.kind !== pm?.kind ? m?.kind : undefined
    const closed = m?.kind !== pm?.kind ? pm?.kind : undefined
    if (opened === 'ask') play('ask')
    if (opened === 'answer') play('challenged')
    if (closed === 'answer') play('answer', 0.7)
    if (closed === 'ask' && opened !== 'result' && opened !== 'wait') play('cancel', 0.6)
    if (m?.kind === 'result' && opened === 'result') play(m.match ? 'match' : 'mismatch')
    if (opened === 'meeting') { play('meeting'); later(() => play('meeting', 0.6, 0.9), 420) }
    if (m?.kind === 'meeting' && pm?.kind === 'meeting' && m.choice !== pm.choice) play('pick', 0.6)
    if (closed === 'meeting') play('vote')
    if (m?.kind === 'tally' && opened === 'tally') {
      later(() => play('tally'), 300)
      if (m.eliminated !== null) later(() => play('sentAway'), 900)
    }
    if (opened === 'end') {
      const crewWon = st.winner === 'crew'
      later(() => play(me.isCopycat !== crewWon ? 'win' : 'lose'), 200)
    }
  }, [st])
}
