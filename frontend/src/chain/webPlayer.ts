// The browser's Player: Zama encryption runs in a web worker. (The bots use node() instead: bots/bots.ts.)
import type { Hex } from 'viem'
import { web } from '@zama-fhe/sdk/web'
import EncryptWorker from '@zama-fhe/sdk/encrypt.worker.js?worker'
import { Player } from './player'

export const browserPlayer = (key: Hex) => new Player(key, web({ offloadWorker: () => new EncryptWorker() }))
