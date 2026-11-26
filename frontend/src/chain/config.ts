// Where the live game is. Shared by the browser and the relay server.
export const GAME_ADDRESS = '0x8223847C3AF2599394434b7340DbD8E886B56cb5' as const
export const TOKEN_ADDRESS = '0xf83c0Bc1e01B825BB087706cb3c6b43ed069A0EA' as const
export const RPC_URL = 'https://ethereum-sepolia-rpc.publicnode.com'
export const EXPLORER = 'https://sepolia.etherscan.io'

/** length of an onchain round / vote. A round ends early once all four bundles are in. */
export const ROUND_SECONDS = 180
/** the last part of a round is kept free to encrypt and send your bundle */
export const SEAL_SECONDS = 90
/** cCHIP has 6 decimals */
export const CHIP = 1_000_000n

// Onchain room numbers are shown as 4 letters (no I / O). The multiplier only spreads neighbours apart.
const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ', M = 24n ** 4n, K = 100_003n, OFFSET = 54_321n
export function roomCode(id: bigint) {
  let n = ((id * K + OFFSET) % M + M) % M
  let s = ''
  for (let i = 0; i < 4; i++) { s = A[Number(n % 24n)] + s; n /= 24n }
  return s
}
export function roomIdOf(code: string): bigint | null {
  if (!/^[A-HJ-NP-Z]{4}$/.test(code)) return null
  let n = 0n
  for (const c of code) n = n * 24n + BigInt(A.indexOf(c))
  let inv = 1n, b = K % M
  for (let e = M / 2n * 2n / 3n - 1n; e > 0n; e >>= 1n) { if (e & 1n) inv = inv * b % M; b = b * b % M }   // K^(phi(M)-1), phi(24^4) = M/3
  return ((n - OFFSET) % M + M) % M * inv % M
}
