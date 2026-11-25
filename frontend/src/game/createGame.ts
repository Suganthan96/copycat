import Phaser from 'phaser'
import { IsoScene } from './IsoScene'
import type { MatchLike } from './match'

export function createGame(parent: HTMLElement, match: MatchLike): Phaser.Game {
  return new Phaser.Game({
    type: Phaser.AUTO,
    parent,
    backgroundColor: '#14102a',
    // the isometric art is smooth vector painting, so keep antialiasing on
    antialias: true,
    scale: { mode: Phaser.Scale.RESIZE, width: '100%', height: '100%' },
    // the scene reads the match rules from the registry
    callbacks: { preBoot: game => { game.registry.set('match', match) } },
    scene: [IsoScene],
  })
}
