import Phaser from 'phaser'
import { HEROES, YOU } from './characters'
import { TILE, MAP_W, MAP_H, frameOf, generateVillage, type VillageMap } from './mapData'

const MOVE_MS = 130
const ZOOM = 3

interface Avatar {
  id: number
  tx: number
  ty: number
  node: Phaser.GameObjects.Container
}

export class ArenaScene extends Phaser.Scene {
  private village!: VillageMap
  private avatars: Avatar[] = []
  private moving = false
  private cursors!: Phaser.Types.Input.Keyboard.CursorKeys
  private wasd!: Record<'W' | 'A' | 'S' | 'D', Phaser.Input.Keyboard.Key>
  private hints!: Phaser.GameObjects.Graphics

  constructor() {
    super('arena')
  }

  preload() {
    const base = import.meta.env.BASE_URL
    this.load.spritesheet('town', `${base}assets/tiles/town/tilemap_packed.png`, { frameWidth: TILE, frameHeight: TILE })
    this.load.spritesheet('dungeon', `${base}assets/tiles/dungeon/tilemap_packed.png`, { frameWidth: TILE, frameHeight: TILE })
  }

  create() {
    this.village = generateVillage()
    this.paintMap()
    this.spawnAvatars()
    this.addLighting()

    const cam = this.cameras.main
    cam.setBounds(0, 0, MAP_W * TILE, MAP_H * TILE)
    cam.setZoom(ZOOM)
    cam.roundPixels = true
    const you = this.avatars[YOU]
    cam.startFollow(you.node, true, 0.12, 0.12)

    this.cursors = this.input.keyboard!.createCursorKeys()
    this.wasd = this.input.keyboard!.addKeys('W,A,S,D') as typeof this.wasd

    this.hints = this.add.graphics().setDepth(50)
    this.drawHints()
  }

  // Bake every tile op into one texture so thousands of sprites cost a single draw.
  private paintMap() {
    const rt = this.add.renderTexture(0, 0, MAP_W * TILE, MAP_H * TILE).setOrigin(0).setDepth(0)
    rt.beginDraw()
    for (const op of this.village.ops) {
      rt.batchDrawFrame(op.sheet, frameOf(op.r, op.c), op.x * TILE, op.y * TILE)
    }
    rt.endDraw()
  }

  private spawnAvatars() {
    HEROES.forEach((hero, i) => {
      const sp = this.village.spawns[i]
      const ring = this.add.graphics()
      ring.lineStyle(1.2, hero.ring, 1)
      ring.strokeEllipse(0, 6, 12, 4.5)
      const sprite = this.add.image(0, 0, 'dungeon', hero.frame)
      const node = this.add.container(sp.x * TILE + TILE / 2, sp.y * TILE + TILE / 2, [ring, sprite]).setDepth(10)

      if (i === YOU) {
        const arrow = this.add.triangle(0, -13, 0, 0, 7, 0, 3.5, 5, 0xffffff).setOrigin(0.5)
        node.add(arrow)
        this.tweens.add({ targets: arrow, y: -16, duration: 500, yoyo: true, repeat: -1, ease: 'Sine.inOut' })
      } else {
        // idle bob so the other characters feel alive
        this.tweens.add({ targets: sprite, y: -1, duration: 700 + i * 90, yoyo: true, repeat: -1, ease: 'Sine.inOut' })
      }
      this.avatars.push({ id: hero.id, tx: sp.x, ty: sp.y, node })
    })
  }

  private addLighting() {
    const w = MAP_W * TILE, h = MAP_H * TILE
    // dusk tint
    this.add.rectangle(0, 0, w, h, 0x5f50a5, 0.42).setOrigin(0).setBlendMode(Phaser.BlendModes.MULTIPLY).setDepth(100)
    // warm lantern glows
    const size = 72
    const tex = this.textures.createCanvas('glow', size, size)!
    const ctx = tex.getContext()
    const grad = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2)
    grad.addColorStop(0, 'rgba(255,170,60,0.45)')
    grad.addColorStop(1, 'rgba(255,170,60,0)')
    ctx.fillStyle = grad
    ctx.fillRect(0, 0, size, size)
    tex.refresh()
    const spots = [...this.village.glows, [20, 13], [20, 13]] as [number, number][]
    for (const [gx, gy] of spots) {
      this.add.image(gx * TILE + TILE / 2, gy * TILE + TILE / 2, 'glow').setBlendMode(Phaser.BlendModes.ADD).setDepth(101)
    }
  }

  private isFree(x: number, y: number) {
    if (x < 0 || y < 0 || x >= MAP_W || y >= MAP_H) return false
    if (this.village.solid[y][x]) return false
    return !this.avatars.some(a => a.tx === x && a.ty === y)
  }

  // faint cyan dots on the tiles the player can step to (the grid itself stays invisible)
  private drawHints() {
    const you = this.avatars[YOU]
    this.hints.clear()
    this.hints.fillStyle(0x22d3ee, 0.9)
    for (const [dx, dy] of [[0, -1], [0, 1], [-1, 0], [1, 0]]) {
      if (this.isFree(you.tx + dx, you.ty + dy)) {
        this.hints.fillCircle((you.tx + dx) * TILE + TILE / 2, (you.ty + dy) * TILE + TILE / 2, 1.6)
      }
    }
  }

  private tryMove(dx: number, dy: number) {
    const you = this.avatars[YOU]
    const nx = you.tx + dx, ny = you.ty + dy
    if (!this.isFree(nx, ny)) return
    you.tx = nx
    you.ty = ny
    this.moving = true
    this.hints.clear()
    this.tweens.add({
      targets: you.node,
      x: nx * TILE + TILE / 2,
      y: ny * TILE + TILE / 2,
      duration: MOVE_MS,
      ease: 'Linear',
      onComplete: () => { this.moving = false; this.drawHints() },
    })
  }

  update() {
    if (this.moving) return
    const left = this.cursors.left.isDown || this.wasd.A.isDown
    const right = this.cursors.right.isDown || this.wasd.D.isDown
    const up = this.cursors.up.isDown || this.wasd.W.isDown
    const down = this.cursors.down.isDown || this.wasd.S.isDown
    if (left) this.tryMove(-1, 0)
    else if (right) this.tryMove(1, 0)
    else if (up) this.tryMove(0, -1)
    else if (down) this.tryMove(0, 1)
  }
}
