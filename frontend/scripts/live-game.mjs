// Plays Copycat on Sepolia for real: real encrypted inputs, user decryption and KMS public decryption.
//   PRIVATE_KEY=... GAME=0x... MODE=probe|full node scripts/live-game.mjs
// The four players are throwaway wallets derived in memory from PRIVATE_KEY (never written anywhere);
// they are funded from it and swept back at the end.
import { readFileSync } from 'node:fs'
import { createPublicClient, createWalletClient, http, parseEther, formatEther, keccak256, concat, toHex, parseEventLogs, encodeFunctionData } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { sepolia as chain } from 'viem/chains'
import { ZamaSDK } from '@zama-fhe/sdk'
import { createConfig } from '@zama-fhe/sdk/viem'
import { sepolia } from '@zama-fhe/sdk/chains'
import { node } from '@zama-fhe/sdk/node'

const RPC = process.env.RPC ?? 'https://ethereum-sepolia-rpc.publicnode.com'
const GAME = process.env.GAME
const MODE = process.env.MODE ?? 'probe'
const FUND = parseEther(process.env.FUND ?? '0.02')
const abi = JSON.parse(readFileSync(new URL('../../contracts/artifacts/contracts/CopycatGame.sol/CopycatGame.json', import.meta.url))).abi
const raw = process.env.PRIVATE_KEY.replace(/^0x/, '')
const NONE = 255, UNKNOWN = 8
const FEES = { maxFeePerGas: 200_000_000n, maxPriorityFeePerGas: 100_000_000n }

const pub = createPublicClient({ chain, transport: http(RPC, { retryCount: 6 }), pollingInterval: 3000 })
const owner = privateKeyToAccount(`0x${raw}`)
const players = [0, 1, 2, 3].map(i => privateKeyToAccount(keccak256(concat([`0x${raw}`, toHex(`copycat-live-${i}`)]))))
const wallet = a => createWalletClient({ account: a, chain, transport: http(RPC, { retryCount: 6 }) })
const W = players.map(wallet), O = wallet(owner)
const sdks = players.map((_, i) => new ZamaSDK(createConfig({ chains: [sepolia], publicClient: pub, walletClient: W[i], relayers: { [sepolia.id]: node() } })))
const read = (functionName, args = []) => pub.readContract({ address: GAME, abi, functionName, args })
const t0 = Date.now(); const log = (...a) => console.log(`[${((Date.now() - t0) / 1000).toFixed(0)}s]`, ...a)
let spent = 0n
async function tx(w, name, functionName, args, gas) {
  const s = Date.now()
  const hash = await w.writeContract({ address: GAME, abi, functionName, args, ...FEES, ...(gas ? { gas } : {}) })
  const r = await pub.waitForTransactionReceipt({ hash, timeout: 300_000 })
  spent += r.gasUsed * r.effectiveGasPrice
  log(name, r.status, `gas ${(Number(r.gasUsed) / 1e6).toFixed(2)}M`, `${((Date.now() - s) / 1000).toFixed(0)}s`, hash)
  if (r.status !== 'success') throw new Error(name + ' reverted')
  return r
}
async function retry(what, fn, n = 12) {
  for (let i = 0; ; i++) try { return await fn() } catch (e) {
    if (i >= n) throw e
    log(`  ${what}: retry (${(e.shortMessage ?? e.message ?? String(e)).slice(0, 110)})`)
    await new Promise(r => setTimeout(r, 5000))
  }
}
const pubDec = hs => retry('public decrypt', () => sdks[0].decryption.decryptPublicValues(hs))
async function userDec(i, hs) {
  const r = await retry(`user decrypt p${i}`, () => sdks[i].decryption.decryptValues(hs.map(h => ({ encryptedValue: h, contractAddress: GAME }))))
  return hs.map(h => r[h])
}
async function mine(id, i) {
  const h = await read('getSeatHandles', [id, i])
  const [cc, av, look, k0, k1, k2] = await userDec(i, [h.isCopycat, h.avatar, h.look, ...h.known])
  return { cc: Boolean(cc), avatar: Number(av), look: Number(look), known: [k0, k1, k2].map(Number) }
}
async function submit(id, i, b = {}) {
  const s = Date.now()
  const u8 = v => ({ value: BigInt(v), type: 'euint8' })
  const { encryptedValues: e, inputProof } = await retry(`encrypt p${i}`, () => sdks[i].encrypt({
    contractAddress: GAME, userAddress: players[i].address,
    values: [u8(b.copy ?? NONE), u8(b.target ?? NONE), u8(b.slot ?? 0), ...(b.bluff ?? [8, 8, 8]).map(u8), ...(b.station ?? [8, 8, 8]).map(u8),
      ...(b.timed ?? [false, false, false]).map(v => ({ value: v, type: 'ebool' }))],
  }))
  log(`  encrypted bundle p${i} in ${((Date.now() - s) / 1000).toFixed(1)}s`)
  return tx(W[i], `submitRound p${i}`, 'submitRound', [id, { copyTarget: e[0], challengeTarget: e[1], challengeSlot: e[2], bluff: [e[3], e[4], e[5]], station: [e[6], e[7], e[8]], timed: [e[9], e[10], e[11]] }, inputProof])
}
async function endRound(id) {
  let last
  for (let n = 0; n < 8; n++) {
    last = await tx(O, `endRound #${n}`, 'endRound', [id])
    const ev = parseEventLogs({ abi, logs: last.logs, eventName: 'RoundEnded' })[0]
    if (ev) {
      const hs = [ev.args.copiedFace, ev.args.glitchFace ?? ev.args.glitchAvatar, ...ev.args.stations]
      const s = Date.now(), r = await pubDec(hs)
      log(`  public results in ${((Date.now() - s) / 1000).toFixed(1)}s`)
      const v = hs.map(h => Number(r.clearValues[h]))
      return { copiedFace: v[0], glitchFace: v[1], stations: v.slice(2) }
    }
  }
}
async function voteAll(id, ballots) {
  for (let i = 0; i < 4; i++) {
    const { encryptedValues: e, inputProof } = await retry('encrypt ballot', () => sdks[i].encrypt({ contractAddress: GAME, userAddress: players[i].address, values: [{ value: BigInt(ballots[i]), type: 'euint8' }] }))
    await tx(W[i], `vote p${i}`, 'vote', [id, e[0], inputProof])
  }
  const hs = [...await read('getTallyHandles', [id])]
  const r = await pubDec(hs)
  log('  tally', hs.map(h => Number(r.clearValues[h])).join(' '))
  await tx(O, 'resolveVote', 'resolveVote', [id, r.abiEncodedClearValues, r.decryptionProof])
}
async function sweep() {
  for (let i = 0; i < 4; i++) {
    // the receiver may be a delegated (EIP-7702) account, so a plain 21000-gas transfer can run out
    const bal = await pub.getBalance({ address: players[i].address }), gas = 150_000n, fee = gas * FEES.maxFeePerGas
    if (bal <= fee) continue
    const h = await W[i].sendTransaction({ to: owner.address, value: bal - fee, gas, ...FEES }).catch(e => log('sweep', i, e.shortMessage))
    if (h) await pub.waitForTransactionReceipt({ hash: h })
  }
}
const assert = (c, m) => { if (!c) throw new Error('CHECK FAILED: ' + m); log('  ✓', m) }

const before = await pub.getBalance({ address: owner.address })
try {
  if (MODE === 'sweep') { await sweep(); process.exitCode = 0 } else {
    for (const p of players) {
      const b = await pub.getBalance({ address: p.address })
      if (b < FUND) await pub.waitForTransactionReceipt({ hash: await O.sendTransaction({ to: p.address, value: FUND - b, ...FEES }) })
    }
    log('funded 4 throwaway players')
    const id = await read('nextRoomId')
    await tx(W[0], 'createRoom', 'createRoom', [0n, 60])
    for (let i = 1; i < 4; i++) await tx(W[i], `joinRoom p${i}`, 'joinRoom', [id])
    await tx(W[0], 'startGame', 'startGame', [id, '0x', '0x'])
    const s = Date.now()
    const all = []
    for (let i = 0; i < 4; i++) all.push(await mine(id, i))
    log(`  roles decrypted in ${((Date.now() - s) / 1000).toFixed(1)}s`)
    const cc = all.findIndex(m => m.cc)
    assert(all.filter(m => m.cc).length === 1, 'exactly one Copycat')
    assert(JSON.stringify(all.map(m => m.avatar).sort()) === '[0,1,2,3]', 'avatars are a permutation')
    assert(JSON.stringify(all.map(m => m.look).sort()) === '[0,1,2,3]', 'faces are a permutation')
    let denied = false
    const h1 = await read('getSeatHandles', [id, 1])
    try { await sdks[0].decryption.decryptValues([{ encryptedValue: h1.isCopycat, contractAddress: GAME }]) } catch { denied = true }
    assert(denied, "player 0 can't decrypt player 1's role")

    const victim = all.findIndex(m => !m.cc)
    const crew2 = all.findIndex((m, i) => !m.cc && i !== victim)
    // round 1: the Copycat copies, one Crew challenges the Copycat, one hits the archery range
    for (let i = 0; i < 4; i++) await submit(id, i, i === cc ? { copy: all[victim].avatar } : i === victim ? { target: all[cc].avatar, slot: 0 } : i === crew2 ? { station: [all[crew2].known[0], 8, 8], timed: [true, false, false] } : {})
    const r1 = await endRound(id)
    assert(r1.copiedFace === all[victim].look, 'the copy landed on the right face')
    assert(r1.stations[all[crew2].avatar * 3] === 2, 'the archery HIT is public, by avatar')
    const hv = await read('getSeatHandles', [id, victim])
    const [made, match] = await userDec(victim, [hv.challenged, hv.challengeResult])
    assert(Boolean(made) && !Boolean(match), 'the challenger privately reads MISMATCH on the Copycat')
    const after = await mine(id, cc)
    assert(after.look === all[victim].look && after.known.filter(k => k !== UNKNOWN).length === 1, 'the Copycat wears the face and knows one trait')
    const k = after.known.findIndex(x => x !== UNKNOWN)
    assert(after.known[k] === all[victim].known[k], 'and the trait is the right one')

    if (MODE === 'full') {
      for (let n = 2; n <= 3; n++) { for (let i = 0; i < 4; i++) await submit(id, i); await endRound(id) }
      const now = await mine(id, cc)
      await voteAll(id, [now.avatar, now.avatar, now.avatar, now.avatar])
      const hs = [...await read('getRevealHandles', [id])]
      const r = await pubDec(hs)
      await tx(O, 'settle', 'settle', [id, r.abiEncodedClearValues, r.decryptionProof])
      const room = await read('getRoom', [id])
      assert(room.winner === 1 && room.copycatSeat === cc, 'Crew win; the revealed Copycat is the right seat')
    }
    log('ALL GOOD')
  }
} catch (e) { console.error('FAILED:', e.shortMessage ?? e.message, (e.metaMessages ?? []).join(' '), String(e.cause?.message ?? '').slice(0, 600)); process.exitCode = 1 } finally {
  await sweep().catch(e => log('sweep failed', e.shortMessage))
  const end = await pub.getBalance({ address: owner.address })
  log(`cost ${formatEther(before - end)} ETH; deployer balance ${formatEther(end)}`)
  process.exit()
}
