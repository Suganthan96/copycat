import Phaser from 'phaser'
import { HEROES } from './characters'
import { MAP_W, MAP_H, generateVillage, type Station, type VillageMap } from './mapData'
import { createIsoPainter, type IsoPainter, type IsoSprite } from './iso/renderIso'
import { STATIONS, type MatchLike } from './match'
import { footstep, play, type Sfx } from './sound'

// Playable isometric village.
//  - ground is one baked texture; every tree/house/prop is its own image, depth-sorted by x+y,
//    so heroes walk behind and in front of things correctly
//  - heroes have 16 facing directions: they turn smoothly through each in-between pose, face
//    where they walk, and face whoever they talk to; 3-frame walk cycle
//  - move with WASD / arrow keys (two keys = diagonal); E = Copy, C = Challenge, F = use a station
//  - the match rules live in match.ts; this scene shows them on the map and drives the bots

const STEP_MS = 190
const ZOOM = 1.35
const PLAZA = { x: 36, y: 22 }

// 8 grid directions
const DIRS8 = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]] as const

// 16 facing directions, 22.5 degrees apart, counted from "toward the camera" (screen-down)
// round through the screen-left: 0 S, 4 W, 8 N, 12 E. The painter has views 0..8; 9..15 are mirrors.
const TURN_MS = 32                     // time per 22.5-degree turn step
function dirFor(sx: number, sy: number) {
  const deg = (Math.atan2(-sx, sy) * 180) / Math.PI
  return ((Math.round(deg / 22.5) % 16) + 16) % 16
}
const viewOf = (dir: number) => (dir <= 8 ? { view: dir, flip: false } : { view: 16 - dir, flip: true })

interface Avatar {
  id: number
  look: number
  tx: number
  ty: number
  homeX: number
  homeY: number
  img: Phaser.GameObjects.Image
  badge: Phaser.GameObjects.Text      // your private ✓ / ✗ challenge result
  seat: Phaser.GameObjects.Text       // A-D during a meeting
  dir: number                         // facing shown now (0..15)
  want: number                        // facing it is turning toward
  turnAt: number                      // next time it may turn one step
  step: number                        // current walk frame (-1, 0, 1)
  foot: 1 | -1
  steps: { x: number; y: number }[]   // online: steps received but not walked yet
  moving: boolean
}

export class IsoScene extends Phaser.Scene {
  private map!: VillageMap
  private painter!: IsoPainter
  private match!: MatchLike
  private get me() { return this.match.state.me }      // online your avatar changes after every blackout
  private avatars: Avatar[] = []
  private cursors!: Phaser.Types.Input.Keyboard.CursorKeys
  private wasd!: Record<'W' | 'A' | 'S' | 'D' | 'E' | 'C' | 'F', Phaser.Input.Keyboard.Key>
  private stationRing!: Phaser.GameObjects.Graphics
  private marker!: Phaser.GameObjects.Triangle
  private reachRing!: Phaser.GameObjects.Graphics
  private unsubs: (() => void)[] = []
  private busy = false                 // blackout / seating animation running

  constructor() {
    super('iso')
  }

  create() {
    // a game that is already being torn down (React dev mode mounts twice) must not hook into the match
    if ((this.game as unknown as { pendingDestroy: boolean }).pendingDestroy) return
    this.match = this.registry.get('match') as MatchLike
    this.avatars = []
    this.map = generateVillage()
    this.painter = createIsoPainter(this.map)
    const p = this.painter

    // ground + objects
    if (!this.textures.exists('iso-ground')) this.textures.addCanvas('iso-ground', p.paintGround())
    this.add.image(0, 0, 'iso-ground').setOrigin(0).setDepth(-10)
    this.reachRing = this.add.graphics().setDepth(-4)
    this.stationRing = this.add.graphics().setDepth(-4)
    for (const o of p.objects) {
      const [sx, sy] = p.C(o.x, o.y)
      this.place(p.sprite(o), sx, sy).setDepth(p.depthOf(o))
    }

    // heroes: pre-build all 27 frames (9 painted views x 3 steps) for each face; mirroring gives 16 directions
    HEROES.forEach((_, i) => {
      for (let view = 0; view <= 8; view++) for (const step of [-1, 0, 1]) this.textureFor(p.heroSprite(i, false, view, step))
    })
    HEROES.forEach((_, i) => {
      const sp = this.match.state.pos[i] ?? this.map.spawns[i]      // online: shared positions
      const face = this.match.state.players[i].look
      const [sx, sy] = p.C(sp.x, sp.y)
      const img = this.place(p.heroSprite(face, false, 0), sx, sy).setDepth(sp.x + sp.y + 0.5)
      const label = (color: string) => this.add.text(sx, sy, '', {
        fontFamily: '"Press Start 2P", monospace', fontSize: '13px', color, stroke: '#2a1330', strokeThickness: 5,
      }).setOrigin(0.5, 1).setDepth(1001)
      this.avatars.push({
        id: i, look: face, tx: sp.x, ty: sp.y, homeX: sp.x, homeY: sp.y, img,
        badge: label('#ffffff'), seat: label('#f59e0b').setVisible(false),
        dir: 0, want: 0, turnAt: 0, step: 0, foot: 1, moving: false, steps: [],
      })
    })
    const you = this.avatars[this.me]
    this.marker = this.add.triangle(you.img.x, you.img.y - 76, 0, 0, 16, 0, 8, 10, 0xffffff)
      .setStrokeStyle(2.5, 0x2a1330).setDepth(1000)

    if (!this.match.online) this.avatars.forEach((a, i) => { if (i !== this.me) this.scheduleBot(a) })

    // camera
    const cam = this.cameras.main
    cam.setBackgroundColor('#14102a')
    cam.setBounds(0, 0, p.W, p.H)
    cam.setZoom(ZOOM)
    cam.startFollow(you.img, true, 0.12, 0.12, 0, 40)

    // input
    this.cursors = this.input.keyboard!.createCursorKeys()
    this.wasd = this.input.keyboard!.addKeys('W,A,S,D,E,C,F') as typeof this.wasd
    this.wasd.F.on('down', () => { this.faceStation(); this.match.startActivity() })
    this.wasd.E.on('down', () => { this.faceEachOther(); this.match.youCopy() })
    this.wasd.C.on('down', () => { this.faceEachOther(); this.match.askChallenge() })

    // match events -> map
    this.unsubs = [
      this.match.on('look', id => this.setLook(this.avatars[id], this.match.state.players[id].look)),
      this.match.on('blackout', () => this.blackout()),
      this.match.on('glitch', id => this.glitch(this.avatars[id])),
      this.match.on('meeting', () => this.seatForMeeting()),
      this.match.on('marks', () => this.refreshBadges()),
      this.match.on('reset', () => this.scene.restart()),
      this.match.on('move', id => this.remoteStep(this.avatars[id])),
      this.match.on('sync', () => this.syncAll()),
      this.match.on('activity', (id, hit, k) => this.activityShown(this.avatars[id], hit === 1, STATIONS[k])),
    ]
    const unhook = () => { this.unsubs.forEach(u => u()); this.unsubs = [] }
    this.events.once('shutdown', unhook)
    this.events.once('destroy', unhook)
    this.game.events.once('destroy', unhook)
    this.refreshBadges()
  }

  // ---------------------------------------------------------------- sprites
  private textureFor(spr: IsoSprite) {
    if (!this.textures.exists(spr.key)) this.textures.addCanvas(spr.key, spr.canvas)
    return spr.key
  }

  private place(spr: IsoSprite, sx: number, sy: number) {
    return this.add.image(sx, sy, this.textureFor(spr)).setOrigin(spr.ax / spr.canvas.width, spr.ay / spr.canvas.height)
  }

  private pose(a: Avatar, step = a.step) {
    a.step = step
    const { view, flip } = viewOf(a.dir)
    a.img.setTexture(this.painter.heroSprite(a.look, false, view, step).key).setFlipX(flip)
  }

  private setLook(a: Avatar, look: number) {
    a.look = look
    this.pose(a, 0)
  }

  /** online: snap every avatar to the shared state (faces, positions, and who the camera follows) */
  private syncAll() {
    this.tweens.killTweensOf(this.avatars.map(a => a.img))
    this.avatars.forEach((a, i) => {
      a.moving = false
      a.steps = []
      this.setLook(a, this.match.state.players[i].look)
      const at = this.match.state.pos[i]
      if (at) this.moveInstant(a, at.x, at.y)
      this.face(a, 1, 1, true)
    })
    this.cameras.main.startFollow(this.avatars[this.me].img, true, 0.12, 0.12, 0, 40)
    this.refreshBadges()
  }

  /** online: another player took a step (or the relay put us back) */
  private remoteStep(a: Avatar) {
    const at = this.match.state.pos[a.id]
    if (!at || this.busy) return
    if (a.id === this.me) {
      if (a.tx !== at.x || a.ty !== at.y) { this.tweens.killTweensOf(a.img); a.moving = false; this.moveInstant(a, at.x, at.y) }
      return
    }
    // steps can arrive in bursts (a busy network or machine): queue them and walk each one, a little faster to catch up
    const last = a.steps.length ? a.steps[a.steps.length - 1] : { x: a.tx, y: a.ty }
    if (last.x === at.x && last.y === at.y) return
    if (Math.max(Math.abs(at.x - last.x), Math.abs(at.y - last.y)) > 1 || a.steps.length > 6) {
      a.steps = []; this.tweens.killTweensOf(a.img); a.moving = false; this.moveInstant(a, at.x, at.y); return
    }
    a.steps.push({ x: at.x, y: at.y })
    if (!a.moving) this.walkQueue(a)
  }
  private walkQueue(a: Avatar) {
    const next = a.steps.shift()
    if (!next || this.busy) { a.steps = []; return }
    this.stepTo(a, next.x, next.y, () => this.walkQueue(a), true, a.steps.length ? 0.6 : 1)
  }

  /** online: steps that arrived while an animation was running */
  private catchUp() {
    if (this.match.online) this.avatars.forEach(a => { if (a.id !== this.me) this.remoteStep(a) })
  }

  private moveInstant(a: Avatar, x: number, y: number) {
    const [sx, sy] = this.painter.C(x, y)
    a.tx = x; a.ty = y
    a.img.setPosition(sx, sy).setDepth(x + y + 0.5)
  }

  // ---------------------------------------------------------------- grid
  private isFree(x: number, y: number, ignore?: Avatar) {
    if (x < 0 || y < 0 || x >= MAP_W || y >= MAP_H) return false
    if (this.map.solid[y][x]) return false
    return !this.avatars.some(a => a !== ignore && a.tx === x && a.ty === y)
  }

  // diagonal steps also need one open side so you can't squeeze between two touching corners
  private canStep(x: number, y: number, dx: number, dy: number, a: Avatar) {
    if (!this.isFree(x + dx, y + dy, a)) return false
    if (dx && dy) return this.isFree(x + dx, y, a) || this.isFree(x, y + dy, a)
    return true
  }

  private touching(a: Avatar, b: Avatar) {
    return Math.max(Math.abs(a.tx - b.tx), Math.abs(a.ty - b.ty)) <= 1
  }

  // breadth-first search over walkable tiles; `goal` decides when we've arrived
  private findPath(a: Avatar, goal: (x: number, y: number) => boolean, limit = 600) {
    const prev = new Map<number, number>()
    const id = (x: number, y: number) => y * MAP_W + x
    const start = id(a.tx, a.ty)
    const queue = [start]
    prev.set(start, -1)
    let end = -1
    while (queue.length && prev.size < limit) {
      const cur = queue.shift()!
      const cx = cur % MAP_W, cy = Math.floor(cur / MAP_W)
      if (cur !== start && goal(cx, cy)) { end = cur; break }
      for (const [dx, dy] of DIRS8) {
        const n = id(cx + dx, cy + dy)
        if (prev.has(n) || !this.canStep(cx, cy, dx, dy, a)) continue
        prev.set(n, cur)
        queue.push(n)
      }
    }
    if (end < 0) return []
    const out: { x: number; y: number }[] = []
    for (let c = end; c !== start; c = prev.get(c)!) out.unshift({ x: c % MAP_W, y: Math.floor(c / MAP_W) })
    return out
  }

  // ---------------------------------------------------------------- walking
  /** start turning toward a grid step; `snap` turns instantly */
  private face(a: Avatar, dx: number, dy: number, snap = false) {
    this.faceScreen(a, (dx - dy) * 32, (dx + dy) * 16, snap)
  }

  private faceScreen(a: Avatar, sx: number, sy: number, snap = false) {
    if (!sx && !sy) return
    a.want = dirFor(sx, sy)
    if (snap) { a.dir = a.want; this.pose(a) }
  }

  /** rotate one 22.5-degree step at a time toward `want`, the short way round */
  private turnTick(a: Avatar, time: number) {
    if (a.dir === a.want || time < a.turnAt) return
    const diff = (a.want - a.dir + 16) % 16
    a.dir = (a.dir + (diff <= 8 ? 1 : 15)) % 16
    a.turnAt = time + TURN_MS
    this.pose(a)
  }

  private stepTo(a: Avatar, nx: number, ny: number, done?: () => void, trusted = false, pace = 1) {
    const dx = nx - a.tx, dy = ny - a.ty
    this.face(a, dx, dy)                       // always turn, even if the way is blocked
    if (!trusted && !this.canStep(a.tx, a.ty, dx, dy, a)) { done?.(); return }
    // left/right diagonals cover twice the screen distance, so give them a bit longer
    const duration = (dx && dy ? (dx === dy ? STEP_MS : STEP_MS * 1.4) : STEP_MS) * pace
    const [sx, sy] = this.painter.C(nx, ny)
    a.img.setDepth(Math.max(a.tx + a.ty, nx + ny) + 0.5)
    a.tx = nx
    a.ty = ny
    a.moving = true
    if (a.id === this.me) this.match.moved(nx, ny)
    this.stepSound(a)
    this.pose(a, a.foot)
    this.time.delayedCall(duration / 2, () => this.pose(a, 0))
    a.foot = a.foot === 1 ? -1 : 1
    this.tweens.add({
      targets: a.img, x: sx, y: sy, duration, ease: 'Linear',
      onComplete: () => {
        a.img.setDepth(nx + ny + 0.5)
        a.moving = false
        done?.()
      },
    })
  }

  /** your steps are clear; other villagers' steps fade with distance (you can hear someone coming) */
  private stepSound(a: Avatar) {
    const you = this.avatars[this.me]
    if (!you) return
    const vol = a === you ? 0.8 : Math.max(0, 1 - Math.hypot(a.tx - you.tx, a.ty - you.ty) / 9) * 0.45
    footstep(vol, a.foot === 1 ? 1 : -1)
  }

  /** face another hero (or a spot) at its exact angle, not just the nearest grid direction */
  private turnToward(a: Avatar, b: { tx: number; ty: number }) {
    const [ax, ay] = this.painter.C(a.tx, a.ty), [bx, by] = this.painter.C(b.tx, b.ty)
    this.faceScreen(a, bx - ax, by - ay)
  }

  /** you and the person you act on turn to each other */
  private faceEachOther() {
    const id = this.match.state.reach
    if (id === null) return
    const you = this.avatars[this.me], t = this.avatars[id]
    this.turnToward(you, t)
    if (!t.moving) this.turnToward(t, you)
  }

  // ---------------------------------------------------------------- bots
  private scheduleBot(a: Avatar) {
    this.time.delayedCall(Phaser.Math.Between(500, 1600), () => {
      if (!a.moving && !this.busy && !this.match.paused) this.botThink(a)
      this.scheduleBot(a)
    })
  }

  private botThink(a: Avatar) {
    const goal = this.match.goalFor(a.id)
    if (goal?.kind === 'activity') {
      const st = this.map.stations.find(x => x.kind === goal.station)!
      if (this.nextTo(a, st)) {
        this.turnToward(a, { tx: st.x, ty: st.y })
        this.time.delayedCall(450, () => { if (!this.busy) this.match.botAct(a.id) })   // a moment to "play"
        return
      }
      this.walk(a, this.findPath(a, (x, y) => this.nextTo({ tx: x, ty: y }, st), 5000).slice(0, 8))
      return
    }
    if (goal) {
      const t = this.avatars[goal.target]
      if (this.touching(a, t)) {
        this.turnToward(a, t)
        if (!t.moving) this.turnToward(t, a)        // the one being approached looks back
        this.match.botAct(a.id)
        return
      }
      // walk a few steps toward the target, re-planning next time (the target moves too)
      const path = this.findPath(a, (x, y) => Math.max(Math.abs(x - t.tx), Math.abs(y - t.ty)) <= 1, 2500).slice(0, 4)
      this.walk(a, path)
      return
    }
    // otherwise wander around near home
    if (Math.random() < 0.45) return
    const tx = a.homeX + Phaser.Math.Between(-5, 5), ty = a.homeY + Phaser.Math.Between(-5, 5)
    this.walk(a, this.findPath(a, (x, y) => x === tx && y === ty).slice(0, 5))
  }

  private walk(a: Avatar, path: { x: number; y: number }[]) {
    const next = () => {
      const s = path.shift()
      if (s && !this.busy && !this.match.paused) this.stepTo(a, s.x, s.y, next)
    }
    next()
  }

  // ---------------------------------------------------------------- stations
  private nextTo(a: { tx: number; ty: number }, st: Station) {
    return Math.max(Math.abs(a.tx - st.x), Math.abs(a.ty - st.y)) <= 1
  }

  private faceStation() {
    const k = this.match.state.station
    const st = k && this.map.stations.find(x => x.kind === k)
    if (st) this.turnToward(this.avatars[this.me], { tx: st.x, ty: st.y })
  }

  /** HIT / MISS floats up over the player's head: whoever is looking at that spot sees it */
  private activityShown(a: Avatar, hit: boolean, kind: Station['kind']) {
    const st = this.map.stations.find(x => x.kind === kind)
    if (st) this.turnToward(a, { tx: st.x, ty: st.y })
    const txt = this.add.text(a.img.x, a.img.y - 100, hit ? 'HIT!' : 'MISS', {
      fontFamily: '"Press Start 2P", monospace', fontSize: '15px',
      color: hit ? '#6ee7a0' : '#ff6b6b', stroke: '#2a1330', strokeThickness: 5,
    }).setOrigin(0.5, 1).setDepth(1002)
    this.tweens.add({ targets: txt, y: txt.y - 34, alpha: { from: 1, to: 0 }, delay: 1300, duration: 900, ease: 'Sine.in', onComplete: () => txt.destroy() })
    // sounds: the station's own sound, then the hit / miss sting - quieter the further away it is
    const you = this.avatars[this.me]
    const vol = a === you ? 1 : Math.max(0, 1 - Math.hypot(a.tx - you.tx, a.ty - you.ty) / 14)
    if (vol <= 0.05) return
    const sfx: Record<Station['kind'], Sfx> = { archery: 'shoot', cauldron: 'brew', bell: 'strike' }
    play(sfx[kind], vol)
    this.time.delayedCall(kind === 'archery' ? 260 : 380, () => play(hit ? 'hit' : 'miss', vol * 0.8))
  }

  // ---------------------------------------------------------------- match effects
  private refreshBadges() {
    const st = this.match.state
    const marks = st.players[this.me].marks
    for (const a of this.avatars) {
      const m = marks[a.id]
      // only your own private challenge result; glitches leave no marker
      a.badge.setText(m === 'match' ? '✓' : m === 'mismatch' ? '✗' : '')
      a.badge.setColor(m === 'mismatch' ? '#ff6b6b' : '#6ee7a0')
    }
  }

  private glitch(a: Avatar) {
    this.refreshBadges()
    // purple/cyan static flicker for ~1.6 s
    let n = 0
    this.time.addEvent({
      delay: 70, repeat: 22,
      callback: () => {
        n++
        const on = n % 2 === 0
        a.img.setTint(on ? 0xc084fc : 0x22d3ee).setAlpha(on ? 0.45 : 1).setScale(on ? 1.06 : 0.97, on ? 0.94 : 1.03)
        if (n > 22) a.img.clearTint().setAlpha(1).setScale(1)
      },
    })
  }

  // random free tiles around the plaza, for the blackout scatter
  private scatterTiles(n: number) {
    const tiles: [number, number][] = []
    for (let y = PLAZA.y - 7; y <= PLAZA.y + 7; y++) for (let x = PLAZA.x - 7; x <= PLAZA.x + 7; x++) {
      if (x >= 0 && y >= 0 && x < MAP_W && y < MAP_H && !this.map.solid[y][x]) tiles.push([x, y])
    }
    Phaser.Utils.Array.Shuffle(tiles)
    return tiles.slice(0, n)
  }

  private blackout() {
    this.busy = true
    const cam = this.cameras.main
    play('copy', 0.9)                                   // a face was stolen...
    this.time.delayedCall(120, () => play('lightsOut'))  // ...and the lanterns go out
    // plain timers, not the camera's fade events: if a fade was already running (or the tab was in the
    // background) those events never came, and the map kept the old faces and stayed frozen
    cam.fade(450, 8, 6, 20, true)
    window.setTimeout(() => {
      this.tweens.killTweensOf(this.avatars.map(a => a.img))
      if (this.match.online) this.syncAll()
      else {
        const spots = this.scatterTiles(this.avatars.length)
        this.avatars.forEach((a, i) => { a.moving = false; this.moveInstant(a, spots[i][0], spots[i][1]); this.face(a, 1, 1, true) })
        this.refreshBadges()
      }
      window.setTimeout(() => {
        cam.fadeFrom(700, 8, 6, 20, true)
        play('lightsOn', 0.8)
        window.setTimeout(() => { this.busy = false; this.catchUp() }, 750)
      }, 500)
    }, 500)
  }

  // everyone walks (slides) to a seat around the well; seat order left -> right on screen = A, B, C, D
  private seatForMeeting() {
    this.busy = true
    this.tweens.killTweensOf(this.avatars.map(a => a.img))
    const seats: [number, number][] = [[34, 20], [38, 20], [34, 25], [38, 25]]
    const sx = (x: number, y: number) => x - y
    seats.sort((a, b) => sx(...a) - sx(...b))
    // online everyone must agree on the seats, so they go by avatar
    const order = this.match.online ? [...this.avatars] : [...this.avatars].sort((a, b) => sx(a.tx, a.ty) - sx(b.tx, b.ty))
    order.forEach((a, i) => {
      const [x, y] = seats[i]
      const [px, py] = this.painter.C(x, y)
      a.tx = x; a.ty = y; a.moving = false; a.steps = []
      this.tweens.add({ targets: a.img, x: px, y: py, duration: 900, ease: 'Sine.inOut', onComplete: () => a.img.setDepth(x + y + 0.5) })
      a.seat.setText('ABCD'[i]).setVisible(true)
    })
    this.time.delayedCall(950, () => {
      this.avatars.forEach(a => this.turnToward(a, { tx: PLAZA.x, ty: PLAZA.y }))     // everyone looks at the well
      this.match.seatsReady(order.map(a => a.id))
      this.busy = false
      this.catchUp()
    })
  }

  // ---------------------------------------------------------------- frame
  update(time: number) {
    const you = this.avatars[this.me]
    if (!you) return
    const st = this.match.state
    this.marker.setPosition(you.img.x, you.img.y - 76 + Math.sin(time / 220) * 3)
    for (const a of this.avatars) {
      // the map always shows the faces the game says (a missed event must never leave a stale face)
      const look = st.players[a.id]?.look
      if (!this.busy && look !== undefined && a.look !== look) this.setLook(a, look)
      this.turnTick(a, time)
      a.badge.setPosition(a.img.x, a.img.y - (a.look === 0 ? 112 : 92))
      a.seat.setPosition(a.img.x - 26, a.img.y - 60)
      if (st.phase !== 'meeting' && a.seat.visible) a.seat.setVisible(false)
    }

    // who can you touch right now?
    let reach: Avatar | null = null
    if (!this.busy && st.phase === 'play') {
      for (const a of this.avatars) {
        if (a === you || !this.touching(you, a)) continue
        if (!reach || Math.hypot(a.tx - you.tx, a.ty - you.ty) < Math.hypot(reach.tx - you.tx, reach.ty - you.ty)) reach = a
      }
    }
    this.match.setReach(reach ? reach.id : null)

    // which station are you next to? (a person in reach comes first: the ring only shows one thing)
    const near = !this.busy && st.phase === 'play' ? this.map.stations.find(x => this.nextTo(you, x)) ?? null : null
    this.match.setStation(near ? near.kind : null)
    this.stationRing.clear()
    if (near && this.match.canActivity(this.me, near.kind)) {
      const [cx, cy] = this.painter.C(near.x, near.y)
      this.stationRing.lineStyle(4, 0xf59e0b, 0.55 + Math.sin(time / 160) * 0.3)
      this.stationRing.strokeEllipse(cx, cy + 1, 58, 26)
    }
    this.reachRing.clear()
    const me = st.players[st.me]
    if (reach && (this.match.canChallenge(st.me, reach.id) || this.match.canCopy(st.me, reach.id))) {
      const pulse = 0.55 + Math.sin(time / 160) * 0.3
      this.reachRing.lineStyle(4, me.isCopycat ? 0xc084fc : 0x22d3ee, pulse)
      this.reachRing.strokeEllipse(reach.img.x, reach.img.y + 1, 50, 22)
    }

    if (you.moving || this.busy || this.match.paused) return
    // keys move in screen directions; pressing two gives a diagonal (8 directions)
    const k = this.cursors, w = this.wasd
    const h = (k.right.isDown || w.D.isDown ? 1 : 0) - (k.left.isDown || w.A.isDown ? 1 : 0)
    const v = (k.down.isDown || w.S.isDown ? 1 : 0) - (k.up.isDown || w.W.isDown ? 1 : 0)
    if (!h && !v) return
    const dx = Math.sign(h + v), dy = Math.sign(v - h)
    this.stepTo(you, you.tx + dx, you.ty + dy)
  }
}
