// One player's line to Sepolia: the game wallet, the contract and Zama (encrypt / decrypt).
import { createPublicClient, createWalletClient, decodeEventLog, http, type Address, type Hex, type TransactionReceipt } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { sepolia } from 'viem/chains'
import { ZamaSDK } from '@zama-fhe/sdk'
import { createConfig } from '@zama-fhe/sdk/viem'
import { sepolia as zamaSepolia } from '@zama-fhe/sdk/chains'
import { gameAbi, tokenAbi } from './abi'
import { GAME_ADDRESS, RPC_URL, TOKEN_ADDRESS } from './config'

export const NONE = 255
export const UNKNOWN = 8
export enum Phase { None, Lobby, Playing, Voting, Tallying, Revealing, Done }
export enum Winner { None, Crew, Copycat, Cancelled }

const transport = () => http(RPC_URL, { retryCount: 5, retryDelay: 400 })
export const publicClient = createPublicClient({ chain: sepolia, transport: transport(), pollingInterval: 2000 })
const game = { address: GAME_ADDRESS, abi: gameAbi } as const
const token = { address: TOKEN_ADDRESS, abi: tokenAbi } as const
const ZERO = `0x${'0'.repeat(64)}`

export const getRoom = (id: bigint) => publicClient.readContract({ ...game, functionName: 'getRoom', args: [id] })
export type RoomView = Awaited<ReturnType<typeof getRoom>>

export interface Secrets {
  isCopycat: boolean; avatar: number; look: number; known: (number | null)[]
  canChallenge: boolean; challenged: boolean; match: boolean
  looks: number[]                 // by avatar
}
export interface Bundle {
  copyTarget: number; challengeTarget: number; challengeSlot: number
  bluff: number[]; station: number[]; timed: boolean[]
}
type Val = { value: bigint; type: 'euint8' } | { value: boolean; type: 'ebool' }
const u8 = (n: number): Val => ({ value: BigInt(n), type: 'euint8' })

export const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms))
export function errText(e: unknown) {
  const x = e as { shortMessage?: string; message?: string; code?: number }
  if (x.code === 4001) return 'You declined that in your wallet.'
  if (/exceeds the balance|insufficient funds/i.test(`${x.shortMessage ?? ''} ${x.message ?? ''}`)) return 'Your game wallet is out of Sepolia ETH. Send it a little (0.02 is plenty) from your main wallet, then it carries on.'
  const revert = /reverted with the following reason:\s*(.+)|Error: (\w+)\(/.exec(x.message ?? '')
  return (revert?.[2] ?? revert?.[1] ?? x.shortMessage ?? x.message ?? String(e)).slice(0, 220)
}
/** the gateway needs a few seconds to see a new block, so fresh handles are refused at first */
async function patient<T>(fn: () => Promise<T>, tries = 14, quick = false): Promise<T> {
  for (let i = 1; ; i++) {
    try { return await fn() } catch (e) {
      if (i >= tries) throw e
      console.info('[zama] retrying:', errText(e))
      await sleep(quick ? 700 : Math.min(1500 + i * 600, 6000))
    }
  }
}

type Relayers = NonNullable<Parameters<typeof createConfig>[0]['relayers']>
/** how Zama encryption runs: `web()` with a worker in the browser (see webPlayer.ts), `node()` for the bots */
export type ZamaRelayer = Relayers[keyof Relayers]

export class Player {
  readonly account
  private wallet
  private sdk
  private queue: Promise<unknown> = Promise.resolve()
  private warm: Promise<unknown> | null = null

  constructor(key: Hex, relayer: ZamaRelayer) {
    this.account = privateKeyToAccount(key)
    this.wallet = createWalletClient({ account: this.account, chain: sepolia, transport: transport() })
    this.sdk = new ZamaSDK(createConfig({
      chains: [zamaSepolia],
      publicClient,
      walletClient: this.wallet,
      relayers: { [zamaSepolia.id]: relayer },
    }))
  }
  get address(): Address { return this.account.address }
  balance() { return publicClient.getBalance({ address: this.address }) }
  sign(message: string) { return this.account.signMessage({ message }) }

  /** fetch Zama's public key (~50 MB, once) and start the encryption worker before the first round needs them */
  prepare() {
    this.warm ??= this.encrypt([u8(0)]).catch(e => { this.warm = null; throw e })
    return this.warm
  }

  // ---------------------------------------------------------------- transactions
  /** one at a time: two parallel sends from one wallet would fight over the nonce */
  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn)
    this.queue = run.catch(() => {})
    return run
  }
  private async fees() {
    const base = (await publicClient.getBlock()).baseFeePerGas ?? 0n
    const maxPriorityFeePerGas = 100_000_000n
    return { maxPriorityFeePerGas, maxFeePerGas: base * 2n + maxPriorityFeePerGas }
  }
  private async mined(hash: Hex, pollingInterval?: number) {
    const r = await publicClient.waitForTransactionReceipt({ hash, timeout: 180_000, pollingInterval })
    if (r.status !== 'success') throw new Error('The transaction was rejected by the contract.')
    return r
  }
  private call(functionName: string, args: readonly unknown[], to: 'game' | 'token' = 'game', spare = 0n): Promise<TransactionReceipt> {
    return this.enqueue(async () => {
      const req = { ...(to === 'game' ? game : token), functionName, args, account: this.account } as never
      const gas = await publicClient.estimateContractGas(req)          // also catches reverts before paying
      const hash = await this.wallet.writeContract({ ...(req as object), gas: gas * 5n / 4n + spare, ...(await this.fees()) } as never)
      return this.mined(hash)
    })
  }

  async createRoom(stake: bigint, seconds: number) {
    const r = await this.call('createRoom', [stake, seconds])
    for (const l of r.logs) {
      try {
        const ev = decodeEventLog({ abi: gameAbi, ...l })
        if (ev.eventName === 'RoomCreated') return ev.args.roomId
      } catch { /* another contract's log */ }
    }
    throw new Error('The room was not created.')
  }
  join(id: bigint) { return this.call('joinRoom', [id]) }
  leave(id: bigint) { return this.call('leaveRoom', [id]) }
  kick(id: bigint, seat: number) { return this.call('kick', [id, seat]) }
  async start(id: bigint, stake: bigint) {
    if (stake === 0n) return this.call('startGame', [id, '0x', '0x'])
    const handles = await publicClient.readContract({ ...game, functionName: 'getPaidHandles', args: [id] })
    const { clear, abiEncoded, proof } = await this.openPublic(handles)
    const unpaid = clear.findIndex(v => !v)
    if (unpaid >= 0) throw new Error(`Player ${unpaid + 1}'s stake didn't arrive. Remove them and let them join again.`)
    return this.call('startGame', [id, abiEncoded, proof])
  }
  /** free test chips, and permission for the game to take the stake */
  async getChips(amount: bigint) {
    await this.call('faucet', [this.address, amount], 'token')
    const ok = await publicClient.readContract({ ...token, functionName: 'isOperator', args: [this.address, GAME_ADDRESS] })
    if (!ok) await this.call('setOperator', [GAME_ADDRESS, Math.floor(Date.now() / 1000) + 30 * 86400], 'token')
  }

  async submitRound(id: bigint, b: Bundle) {
    const { values: v, proof } = await this.encrypt([
      u8(b.copyTarget), u8(b.challengeTarget), u8(b.challengeSlot), ...b.bluff.map(u8), ...b.station.map(u8),
      ...b.timed.map((value): Val => ({ value, type: 'ebool' })),
    ])
    return this.call('submitRound', [id, {
      copyTarget: v[0], challengeTarget: v[1], challengeSlot: v[2],
      bluff: [v[3], v[4], v[5]], station: [v[6], v[7], v[8]], timed: [v[9], v[10], v[11]],
    }, proof])
  }
  /** encrypt a challenge on `target` for all three traits at once, so it's ready before the trait is picked */
  prepareChallenge(target: number) { return this.encrypt([u8(target), u8(0), u8(1), u8(2)]) }
  /** challenge an avatar right now; only this wallet can open the verdict. Built for speed: encrypted in
   *  advance, no gas estimate, the block checked every second, the verdict asked for at once */
  async challenge(id: bigint, target: number, slot: number, ready?: ReturnType<Player['prepareChallenge']>) {
    const { values, proof } = await (ready ?? this.prepareChallenge(target))
    const receipt = await this.enqueue(async () => {
      const hash = await this.wallet.writeContract({ ...game, functionName: 'challenge', args: [id, values[0], values[1 + slot], proof], gas: 2_500_000n, ...(await this.fees()) })
      return this.mined(hash, 1000)
    })
    let handles: [Hex, Hex] | null = null
    for (const l of receipt.logs) {
      try {
        const ev = decodeEventLog({ abi: gameAbi, ...l })
        if (ev.eventName === 'Challenged') handles = [ev.args.valid, ev.args.result]
      } catch { /* another contract's log */ }
    }
    if (!handles) throw new Error('The challenge went through, but its result was not found.')
    const [valid, match] = await this.openPrivate(handles, true)
    return { valid: !!valid, match: !!match, hash: receipt.transactionHash }
  }
  async vote(id: bigint, choice: number) {
    const { values, proof } = await this.encrypt([u8(choice)])
    // whoever lands fourth also closes the vote, and the estimate can't know who that will be
    return this.call('vote', [id, values[0], proof], 'game', 4_000_000n)
  }

  /** every remaining step of endRound, sent back to back so they can share a block */
  endRound(id: bigint, step: number) {
    return this.enqueue(async () => {
      const GAS = [13_000_000n, 6_500_000n, 6_500_000n, 6_500_000n, 6_500_000n, 18_000_000n]   // measured live + ~50%
      const first = await publicClient.estimateContractGas({ ...game, functionName: 'endRound', args: [id], account: this.account })
      const fee = await this.fees()
      let nonce = await publicClient.getTransactionCount({ address: this.address, blockTag: 'pending' })
      const hashes: Hex[] = []
      for (let s = step; s < 6; s++) {
        const gas = s === step ? first * 5n / 4n : GAS[s]
        hashes.push(await this.wallet.writeContract({ ...game, functionName: 'endRound', args: [id], gas, nonce: nonce++, ...fee }))
      }
      for (const h of hashes) await this.mined(h)
    })
  }
  closeVote(id: bigint) { return this.call('closeVote', [id]) }
  async resolveVote(id: bigint) {
    const { abiEncoded, proof } = await this.openPublic(await this.tallyHandles(id))
    return this.call('resolveVote', [id, abiEncoded, proof])
  }
  async settle(id: bigint) {
    const { abiEncoded, proof } = await this.openPublic(await this.revealHandles(id))
    return this.call('settle', [id, abiEncoded, proof])
  }
  claimTimeout(id: bigint) { return this.call('claimTimeout', [id]) }

  /** send what's left in the game wallet back (the receiver may be a smart account, hence the gas margin) */
  withdraw(to: Address) {
    return this.enqueue(async () => {
      const fee = await this.fees()
      const gas = 120_000n
      const value = await this.balance() - gas * fee.maxFeePerGas
      if (value <= 0n) throw new Error('Nothing left to withdraw.')
      return this.mined(await this.wallet.sendTransaction({ to, value, gas, ...fee }))
    })
  }

  // ---------------------------------------------------------------- Zama
  private async encrypt(values: Val[]) {
    const r = await patient(() => this.sdk.encrypt({ values, contractAddress: GAME_ADDRESS, userAddress: this.address }), 4)
    return { values: r.encryptedValues, proof: r.inputProof }
  }

  /** decrypt handles only this player may read (signed by the game wallet, in this browser) */
  private async openPrivate(handles: readonly Hex[], quick = false) {
    const real = [...new Set(handles.filter(h => h !== ZERO))]
    const out = real.length
      ? await patient(() => this.sdk.decryption.decryptValues(real.map(encryptedValue => ({ encryptedValue, contractAddress: GAME_ADDRESS }))), quick ? 40 : 14, quick)
      : {}
    return handles.map(h => (h === ZERO ? undefined : (out as Record<Hex, unknown>)[h]))
  }
  /** decrypt handles the contract made public, with the KMS proof the contract checks */
  private async openPublic(handles: readonly Hex[]) {
    const r = await patient(() => this.sdk.decryption.decryptPublicValues([...handles]))
    return { clear: handles.map(h => Number(r.clearValues[h])), abiEncoded: r.abiEncodedClearValues, proof: r.decryptionProof }
  }

  private tallyHandles(id: bigint) { return publicClient.readContract({ ...game, functionName: 'getTallyHandles', args: [id] }) }
  private revealHandles(id: bigint) { return publicClient.readContract({ ...game, functionName: 'getRevealHandles', args: [id] }) }

  async secrets(id: bigint, seat: number): Promise<Secrets> {
    const [h, looks] = await Promise.all([
      publicClient.readContract({ ...game, functionName: 'getSeatHandles', args: [id, seat] }),
      publicClient.readContract({ ...game, functionName: 'getAvatarLooks', args: [id] }),
    ])
    const v = await this.openPrivate([h.isCopycat, h.avatar, h.look, ...h.known, h.canChallenge, h.challenged, h.challengeResult, ...looks])
    return {
      isCopycat: !!v[0], avatar: Number(v[1]), look: Number(v[2]),
      known: [3, 4, 5].map(i => (Number(v[i]) === UNKNOWN ? null : Number(v[i]))),
      canChallenge: !!v[6], challenged: !!v[7], match: !!v[8],
      looks: [9, 10, 11, 12].map(i => Number(v[i])),
    }
  }
  /** the last round's public results */
  async roundResults(id: bigint) {
    const [copied, glitch, stations] = await publicClient.readContract({ ...game, functionName: 'getRoundResults', args: [id] })
    const { clear } = await this.openPublic([copied, glitch, ...stations])
    return { copiedFace: clear[0], glitchFace: clear[1], stations: clear.slice(2), seed: copied }
  }
  async tally(id: bigint) { return (await this.openPublic(await this.tallyHandles(id))).clear }
  async reveal(id: bigint) {
    const { clear } = await this.openPublic(await this.revealHandles(id))
    return { isCopycat: clear.slice(0, 4).map(Boolean), avatar: clear.slice(4) }
  }
}

/** Number(true) === 1, so booleans and numbers both come out of openPublic as numbers */
export async function chainNow() {
  const before = Date.now()
  const b = await publicClient.getBlock()
  return { chain: Number(b.timestamp), local: before / 1000 }
}
export async function nextRoomId() { return publicClient.readContract({ ...game, functionName: 'nextRoomId' }) }
