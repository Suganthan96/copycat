// Game sounds. Kenney "Interface Sounds" (CC0, public/assets/audio) for the small UI moments, and a few
// sounds made right here with Web Audio where the pack has nothing big enough: footsteps, the village bell,
// the face-steal and the glitch static. Files load lazily; muting is remembered per browser.
//
// Which sound goes with which move lives in one table (SFX) so it's easy to retune.
// A value starting with '#' is synthesised (see SYNTH below), anything else is a file in the pack.

const SFX = {
  click: 'click_002',          // any button
  reveal: 'open_002',          // decrypt my role
  revealCopycat: '#steal',    //   ... and you are the Copycat
  roundStart: '#bell',        // a round begins (village bell)
  tick: 'tick_002',            // last 5 seconds of a round
  reach: 'tick_001',           // someone is in reach
  copy: '#steal',              // the Copycat steals a face
  lightsOut: 'minimize_005',   // lanterns go out (blackout)
  lightsOn: 'maximize_005',    // lanterns come back
  ask: 'question_001',         // you open a challenge
  challenged: 'question_003',  // someone challenges you
  answer: 'select_003',        // you pick an answer
  match: 'confirmation_001',   // challenge result: MATCH
  mismatch: 'error_004',       //                   MISMATCH
  glitch: '#static',           // a stolen face flickers (as long as the flicker on the map)
  meeting: '#bellLow',         // town meeting bell
  pick: 'select_001',          // choose who to vote for
  vote: 'drop_002',            // sealed ballot dropped
  tally: 'switch_004',         // the count opens
  sentAway: 'back_003',        // someone is voted out
  win: 'confirmation_004',
  lose: 'error_007',
  cancel: 'close_002',
  shoot: '#shoot',             // archery: an arrow flies and thunks into the straw
  brew: '#brew',               // cauldron: a potion glugs in and bubbles
  strike: '#strike',           // bell: a bright ring
  hit: 'confirmation_002',     // activity HIT
  miss: 'error_002',           // activity MISS
  aim: 'select_005',           // the timing bar starts
} as const
export type Sfx = keyof typeof SFX

let ctx: AudioContext | null = null
let master: GainNode | null = null
const buffers = new Map<string, AudioBuffer | null>()
const lastPlayed = new Map<string, number>()

const MUTE_KEY = 'copycat.muted'
let muted = (() => { try { return localStorage.getItem(MUTE_KEY) === '1' } catch { return false } })()
const muteSubs = new Set<() => void>()

function audio() {
  if (!ctx) {
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!AC) return null
    ctx = new AC()
    master = ctx.createGain()
    master.gain.value = muted ? 0 : 0.6
    master.connect(ctx.destination)
  }
  if (ctx.state === 'suspended') void ctx.resume()   // browsers start audio only after a key / click
  return ctx
}

async function load(name: string) {
  if (buffers.has(name)) return buffers.get(name) ?? null
  buffers.set(name, null)                            // mark as loading, so it's fetched once
  try {
    const a = audio()
    if (!a) return null
    const res = await fetch(`/assets/audio/${name}.ogg`)
    const buf = await a.decodeAudioData(await res.arrayBuffer())
    buffers.set(name, buf)
    return buf
  } catch {
    return null                                      // unsupported codec / offline: stay silent
  }
}

/** warm the cache so the first copy / challenge isn't late */
export function preloadSounds() { for (const n of new Set<string>(Object.values(SFX))) if (!n.startsWith('#')) void load(n) }

/** play a game sound. volume 0..1, rate = pitch (1 = normal) */
export function play(name: Sfx, volume = 1, rate = 1) {
  const a = audio()
  if (!a || !master || muted) return
  const file = SFX[name]
  const now = performance.now()
  if (now - (lastPlayed.get(name) ?? 0) < 60) return  // the same sound twice in a frame is just louder
  lastPlayed.set(name, now)
  if (import.meta.env.DEV) ((window as unknown as { __sfx?: string[] }).__sfx ??= []).push(name)   // for tests
  if (file.startsWith('#')) { SYNTH[file.slice(1) as keyof typeof SYNTH](a, master, volume, rate); return }
  void load(file).then(buf => {
    if (!buf || !ctx || !master) return
    const src = ctx.createBufferSource()
    src.buffer = buf
    src.playbackRate.value = rate
    const g = ctx.createGain()
    g.gain.value = volume
    src.connect(g).connect(master)
    src.start()
  })
}

/** a soft footstep on packed dirt: a short filtered noise thump. `side` alternates left/right foot */
export function footstep(volume = 1, side: 1 | -1 = 1) {
  const a = audio()
  if (!a || !master || muted || volume <= 0.02) return
  const t = a.currentTime
  const len = 0.09
  const buf = a.createBuffer(1, Math.ceil(a.sampleRate * len), a.sampleRate)
  const d = buf.getChannelData(0)
  for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / d.length, 3)
  const src = a.createBufferSource()
  src.buffer = buf
  const lp = a.createBiquadFilter()
  lp.type = 'lowpass'
  lp.frequency.value = (side === 1 ? 900 : 760) + Math.random() * 200
  const g = a.createGain()
  g.gain.setValueAtTime(0.0001, t)
  g.gain.exponentialRampToValueAtTime(0.5 * volume, t + 0.008)
  g.gain.exponentialRampToValueAtTime(0.0001, t + len)
  src.connect(lp).connect(g).connect(master)
  src.start(t)
}

export function isMuted() { return muted }
export function setMuted(m: boolean) {
  muted = m
  try { localStorage.setItem(MUTE_KEY, m ? '1' : '0') } catch { /* private mode */ }
  if (master && ctx) master.gain.setTargetAtTime(m ? 0 : 0.6, ctx.currentTime, 0.02)
  muteSubs.forEach(fn => fn())
}
export function onMuteChange(fn: () => void) { muteSubs.add(fn); return () => { muteSubs.delete(fn) } }

// ---------------------------------------------------------------- synthesised sounds
function noise(a: AudioContext, seconds: number, hold = 1) {
  const buf = a.createBuffer(1, Math.ceil(a.sampleRate * seconds), a.sampleRate)
  const d = buf.getChannelData(0)
  let v = 0
  for (let i = 0; i < d.length; i++) { if (i % hold === 0) v = Math.random() * 2 - 1; d[i] = v }   // hold > 1 = crunchy, bit-crushed
  return buf
}

/** a struck bell: a few inharmonic sine partials that ring out */
function bell(a: AudioContext, out: AudioNode, volume: number, freq: number, ring: number) {
  const t = a.currentTime
  for (const [mult, amp, decay] of [[1, 1, 1], [2.0, 0.5, 0.7], [2.76, 0.35, 0.5], [5.4, 0.15, 0.25]]) {
    const o = a.createOscillator(), g = a.createGain()
    o.type = 'sine'
    o.frequency.value = freq * mult
    g.gain.setValueAtTime(0.0001, t)
    g.gain.exponentialRampToValueAtTime(0.32 * amp * volume, t + 0.006)
    g.gain.exponentialRampToValueAtTime(0.0001, t + ring * decay)
    o.connect(g).connect(out)
    o.start(t); o.stop(t + ring * decay + 0.05)
  }
}

/** crackling static, chopped on and off like the flicker on the map */
function staticBurst(a: AudioContext, out: AudioNode, volume: number, seconds: number, chop: number) {
  const t = a.currentTime
  const src = a.createBufferSource()
  src.buffer = noise(a, seconds, 6)
  const bp = a.createBiquadFilter()
  bp.type = 'bandpass'; bp.frequency.value = 2400; bp.Q.value = 0.8
  const g = a.createGain()
  g.gain.setValueAtTime(0, t)
  for (let s = 0, on = true; s < seconds; s += chop, on = !on) {
    g.gain.setValueAtTime(on ? (0.18 + Math.random() * 0.12) * volume : 0.02 * volume, t + s)
  }
  g.gain.setValueAtTime(0, t + seconds)
  src.connect(bp).connect(g).connect(out)
  src.start(t)
}

const SYNTH = {
  bell: (a: AudioContext, out: AudioNode, v: number, r: number) => bell(a, out, v, 660 * r, 1.6),
  bellLow: (a: AudioContext, out: AudioNode, v: number, r: number) => bell(a, out, v, 392 * r, 2.4),
  // the Copycat takes a face: a warbling sweep up through a burst of static
  steal: (a: AudioContext, out: AudioNode, v: number, r: number) => {
    const t = a.currentTime
    const o = a.createOscillator(), lfo = a.createOscillator(), depth = a.createGain()
    const lp = a.createBiquadFilter(), g = a.createGain()
    o.type = 'sawtooth'
    o.frequency.setValueAtTime(160 * r, t)
    o.frequency.exponentialRampToValueAtTime(880 * r, t + 0.38)
    lfo.frequency.value = 28; depth.gain.value = 40
    lfo.connect(depth).connect(o.frequency)
    lp.type = 'lowpass'; lp.frequency.value = 1800
    g.gain.setValueAtTime(0.0001, t)
    g.gain.exponentialRampToValueAtTime(0.16 * v, t + 0.03)
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.45)
    o.connect(lp).connect(g).connect(out)
    o.start(t); lfo.start(t); o.stop(t + 0.5); lfo.stop(t + 0.5)
    staticBurst(a, out, v * 0.8, 0.42, 0.035)
  },
  // an arrow: a quick airy whoosh, then a dull thunk
  shoot: (a: AudioContext, out: AudioNode, v: number) => {
    const t = a.currentTime
    const src = a.createBufferSource(); src.buffer = noise(a, 0.22)
    const bp = a.createBiquadFilter(); bp.type = 'bandpass'; bp.Q.value = 1.4
    bp.frequency.setValueAtTime(900, t); bp.frequency.exponentialRampToValueAtTime(3200, t + 0.18)
    const g = a.createGain()
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.22 * v, t + 0.12); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.2)
    src.connect(bp).connect(g).connect(out); src.start(t)
    const o = a.createOscillator(), og = a.createGain()
    o.type = 'triangle'; o.frequency.setValueAtTime(190, t + 0.2); o.frequency.exponentialRampToValueAtTime(70, t + 0.32)
    og.gain.setValueAtTime(0.0001, t + 0.2); og.gain.exponentialRampToValueAtTime(0.5 * v, t + 0.205); og.gain.exponentialRampToValueAtTime(0.0001, t + 0.34)
    o.connect(og).connect(out); o.start(t + 0.2); o.stop(t + 0.36)
  },
  // a potion: a handful of bubbles popping at rising pitches
  brew: (a: AudioContext, out: AudioNode, v: number) => {
    const t = a.currentTime
    for (let k = 0; k < 6; k++) {
      const at = t + k * 0.055 + Math.random() * 0.02
      const o = a.createOscillator(), g = a.createGain()
      o.type = 'sine'
      const f = 300 + k * 70 + Math.random() * 80
      o.frequency.setValueAtTime(f, at); o.frequency.exponentialRampToValueAtTime(f * 2.2, at + 0.05)
      g.gain.setValueAtTime(0.0001, at); g.gain.exponentialRampToValueAtTime(0.22 * v, at + 0.008); g.gain.exponentialRampToValueAtTime(0.0001, at + 0.06)
      o.connect(g).connect(out); o.start(at); o.stop(at + 0.07)
    }
  },
  strike: (a: AudioContext, out: AudioNode, v: number, r: number) => bell(a, out, v, 1046 * r, 1.2),
  // the map flickers 23 times, 70 ms apart (IsoScene.glitch)
  static: (a: AudioContext, out: AudioNode, v: number) => staticBurst(a, out, v, 1.6, 0.07),
}
