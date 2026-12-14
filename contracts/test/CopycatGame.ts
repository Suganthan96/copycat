import { FhevmType } from "@fhevm/hardhat-plugin";
import { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";
import { time } from "@nomicfoundation/hardhat-network-helpers";
import { expect } from "chai";
import { ContractTransactionReceipt, ContractTransactionResponse } from "ethers";
import { ethers, fhevm } from "hardhat";

import { CopycatGame, TestToken } from "../types";

const NONE = 255;
const UNKNOWN = 8;
const HCU_TX_LIMIT = 20_000_000;
const HCU_DEPTH_LIMIT = 5_000_000;
const PHASE = { None: 0n, Lobby: 1n, Playing: 2n, Voting: 3n, Tallying: 4n, Revealing: 5n, Done: 6n };
const WINNER = { None: 0n, Crew: 1n, Copycat: 2n, Cancelled: 3n };

interface Bundle {
  copyTarget?: number;
  challengeTarget?: number;
  challengeSlot?: number;
  bluff?: [number, number, number];
  station?: [number, number, number];
  timed?: [boolean, boolean, boolean];
}

describe("CopycatGame", function () {
  this.timeout(600_000);

  let deployer: HardhatEthersSigner;
  let server: HardhatEthersSigner;
  let P: HardhatEthersSigner[];
  let outsider: HardhatEthersSigner;
  let game: CopycatGame;
  let token: TestToken;
  let gameAddr: string;
  let tokenAddr: string;
  const hcu: Record<string, { global: number; depth: number; gas: number }> = {};

  before(async function () {
    const s = await ethers.getSigners();
    [deployer, server] = s;
    P = s.slice(2, 6);
    outsider = s[6];
  });

  beforeEach(async function () {
    if (!fhevm.isMock) this.skip();
    token = (await (await ethers.getContractFactory("TestToken")).connect(deployer).deploy()) as unknown as TestToken;
    tokenAddr = await token.getAddress();
    game = (await (await ethers.getContractFactory("CopycatGame")).deploy(tokenAddr, server.address)) as unknown as CopycatGame;
    gameAddr = await game.getAddress();
  });

  after(function () {
    console.log("\n  FHE compute per transaction (limits: 20M total, 5M depth):");
    for (const [k, v] of Object.entries(hcu)) {
      console.log(`   ${k.padEnd(22)} ${(v.global / 1e6).toFixed(2)}M  depth ${(v.depth / 1e6).toFixed(2)}M  gas ${(v.gas / 1e6).toFixed(2)}M`);
    }
  });

  // ---------------------------------------------------------------- helpers
  async function track(name: string, txp: Promise<ContractTransactionResponse>): Promise<ContractTransactionReceipt> {
    const receipt = (await (await txp).wait())!;
    const info = fhevm.computeTransactionHCU(receipt);
    const prev = hcu[name] ?? { global: 0, depth: 0, gas: 0 };
    hcu[name] = {
      global: Math.max(prev.global, info.globalHCU),
      depth: Math.max(prev.depth, info.maxHCUDepth),
      gas: Math.max(prev.gas, Number(receipt.gasUsed)),
    };
    expect(info.globalHCU, `${name} HCU`).to.be.lessThan(HCU_TX_LIMIT);
    expect(info.maxHCUDepth, `${name} HCU depth`).to.be.lessThan(HCU_DEPTH_LIMIT);
    return receipt;
  }

  async function newRoom(stake = 0n, seconds = 60) {
    const id = await game.nextRoomId();
    await track("createRoom", game.connect(P[0]).createRoom(stake, seconds));
    for (let i = 1; i < 4; i++) await track("joinRoom", game.connect(P[i]).joinRoom(id));
    return id;
  }

  async function start(id: bigint) {
    const room = await game.getRoom(id);
    let clear = "0x";
    let proof = "0x";
    if (room.stake > 0n) {
      const handles = [...(await game.getPaidHandles(id))];
      const r = await fhevm.publicDecrypt(handles);
      clear = r.abiEncodedClearValues;
      proof = r.decryptionProof;
    }
    return track("startGame", game.connect(P[0]).startGame(id, clear, proof));
  }

  async function submit(id: bigint, who: HardhatEthersSigner, b: Bundle = {}) {
    const e = fhevm.createEncryptedInput(gameAddr, who.address);
    e.add8(b.copyTarget ?? NONE);
    e.add8(b.challengeTarget ?? NONE);
    e.add8(b.challengeSlot ?? 0);
    for (const v of b.bluff ?? [UNKNOWN, UNKNOWN, UNKNOWN]) e.add8(v);
    for (const v of b.station ?? [UNKNOWN, UNKNOWN, UNKNOWN]) e.add8(v);
    for (const v of b.timed ?? [false, false, false]) e.addBool(v);
    const enc = await e.encrypt();
    const h = enc.handles;
    return track(
      "submitRound",
      game.connect(who).submitRound(
        id,
        {
          copyTarget: h[0],
          challengeTarget: h[1],
          challengeSlot: h[2],
          bluff: [h[3], h[4], h[5]],
          station: [h[6], h[7], h[8]],
          timed: [h[9], h[10], h[11]],
        } as never,
        enc.inputProof,
      ),
    );
  }

  /** run every endRound step (called by an outsider: anyone may) and return the round's public results */
  async function endRound(id: bigint) {
    for (let i = 0; i < 6; i++) await track(`endRound step ${i}`, game.connect(outsider).endRound(id));
    const r = await game.getRoundResults(id);
    const dec = await fhevm.publicDecrypt([r.copiedFace, r.glitchFace, ...r.stations]);
    const v = (x: string) => Number(dec.clearValues[x as `0x${string}`]);
    return {
      copiedFace: v(r.copiedFace),
      glitchFace: v(r.glitchFace),
      stations: Array.from({ length: 4 }, (_, a) => [0, 1, 2].map(k => v(r.stations[a * 3 + k]))),
    };
  }

  const euint = (h: string, who: HardhatEthersSigner) =>
    fhevm.userDecryptEuint(FhevmType.euint8, h, gameAddr, who).then(Number);
  const ebool = (h: string, who: HardhatEthersSigner) => fhevm.userDecryptEbool(h, gameAddr, who);

  /** what each player can see of itself */
  async function mine(id: bigint, seat: number) {
    const h = await game.getSeatHandles(id, seat);
    return {
      isCopycat: await ebool(h.isCopycat, P[seat]),
      avatar: await euint(h.avatar, P[seat]),
      look: await euint(h.look, P[seat]),
      known: [await euint(h.known[0], P[seat]), await euint(h.known[1], P[seat]), await euint(h.known[2], P[seat])],
      canChallenge: await ebool(h.canChallenge, P[seat]),
    };
  }
  // one at a time: the mock coprocessor can't decrypt in parallel
  async function everyone(id: bigint) {
    const out = [];
    for (let s = 0; s < 4; s++) out.push(await mine(id, s));
    return out;
  }
  async function looks(id: bigint, viewer: HardhatEthersSigner) {
    const hs = await game.getAvatarLooks(id);
    const out: number[] = [];
    for (const h of hs) out.push(await euint(h, viewer));
    return out;
  }

  async function castVotes(id: bigint, ballots: number[]) {
    for (let s = 0; s < 4; s++) {
      const enc = await fhevm.createEncryptedInput(gameAddr, P[s].address).add8(ballots[s]).encrypt();
      await track("vote", game.connect(P[s]).vote(id, enc.handles[0], enc.inputProof));
    }
  }
  async function resolveVote(id: bigint) {
    const r = await fhevm.publicDecrypt([...(await game.getTallyHandles(id))]);
    return track("resolveVote", game.connect(outsider).resolveVote(id, r.abiEncodedClearValues, r.decryptionProof));
  }
  async function settle(id: bigint) {
    const r = await fhevm.publicDecrypt([...(await game.getRevealHandles(id))]);
    return track("settle", game.connect(outsider).settle(id, r.abiEncodedClearValues, r.decryptionProof));
  }
  /** rounds with nobody doing anything */
  async function idleRounds(id: bigint, n: number) {
    for (let i = 0; i < n; i++) {
      for (const p of P) await submit(id, p);
      await endRound(id);
    }
  }

  // ---------------------------------------------------------------- lobby
  describe("lobby", function () {
    it("creates, joins, leaves and kicks", async function () {
      const id = await game.nextRoomId();
      await game.connect(P[0]).createRoom(0, 60);
      await game.connect(P[1]).joinRoom(id);
      await expect(game.connect(P[1]).joinRoom(id)).to.be.revertedWithCustomError(game, "AlreadySeated");
      await game.connect(P[2]).joinRoom(id);
      await game.connect(P[3]).joinRoom(id);
      await expect(game.connect(outsider).joinRoom(id)).to.be.revertedWithCustomError(game, "RoomFull");
      await game.connect(P[3]).leaveRoom(id);
      await expect(game.connect(P[1]).kick(id, 2)).to.be.revertedWithCustomError(game, "NotHost");
      await game.connect(P[0]).kick(id, 2);
      expect((await game.getRoom(id)).seats).to.eq(2n);
      // host leaves: the next player becomes host
      await game.connect(P[0]).leaveRoom(id);
      expect((await game.getRoom(id)).host).to.eq(P[1].address);
      await game.connect(P[1]).leaveRoom(id);
      expect((await game.getRoom(id)).phase).to.eq(PHASE.Done);
    });

    it("the game server can't take a seat", async function () {
      await expect(game.connect(server).createRoom(0, 60)).to.be.revertedWithCustomError(game, "ServerCannotPlay");
    });

    it("rejects bad settings, unknown rooms and early starts", async function () {
      await expect(game.createRoom(0, 5)).to.be.revertedWithCustomError(game, "BadSettings");
      await expect(game.joinRoom(999)).to.be.revertedWithCustomError(game, "BadRoom");
      const id = await game.nextRoomId();
      await game.connect(P[0]).createRoom(0, 60);
      await expect(game.connect(P[0]).startGame(id, "0x", "0x")).to.be.revertedWithCustomError(game, "BadSettings");
    });
  });

  // ---------------------------------------------------------------- the deal
  describe("the deal", function () {
    it("picks exactly one Copycat, hides it, and deals faces, avatars and traits", async function () {
      const id = await newRoom();
      await start(id);
      const all = await everyone(id);
      expect(all.filter(m => m.isCopycat).length).to.eq(1);
      // avatars are a permutation; a seat starts with its avatar's face
      expect(all.map(m => m.avatar).sort()).to.deep.eq([0, 1, 2, 3]);
      expect(all.map(m => m.look).sort()).to.deep.eq([0, 1, 2, 3]);
      // Crew know their face's three traits; the Copycat knows none
      for (const m of all) {
        if (m.isCopycat) expect(m.known).to.deep.eq([UNKNOWN, UNKNOWN, UNKNOWN]);
        else m.known.forEach(k => expect(k).to.be.within(0, 7));
      }
      // the map shows one of each face, and every player can see it
      for (const p of P) {
        const map = await looks(id, p);
        all.forEach(m => expect(map[m.avatar]).to.eq(m.look));
      }
    });

    it("keeps secrets from other players, the server and outsiders", async function () {
      const id = await newRoom();
      await start(id);
      const h = await game.getSeatHandles(id, 0);
      for (const who of [P[1], P[2], outsider, deployer]) {
        await expect(ebool(h.isCopycat, who)).to.be.rejected;
        await expect(euint(h.look, who)).to.be.rejected;
        await expect(euint(h.known[0], who)).to.be.rejected;
        await expect(euint(h.avatar, who)).to.be.rejected;
      }
      // the game server may read which avatar a seat moves (to route movement), and nothing else
      expect(await euint(h.avatar, server)).to.be.within(0, 3);
      await expect(ebool(h.isCopycat, server)).to.be.rejected;
      await expect(euint(h.look, server)).to.be.rejected;
      const avatarLooks = await game.getAvatarLooks(id);
      await expect(euint(avatarLooks[0], server)).to.be.rejected;
      // nothing has been made public before the reveal
      await expect(fhevm.publicDecrypt([h.isCopycat])).to.be.rejected;
    });

    it("makes every seat the Copycat about equally often", async function () {
      const counts = [0, 0, 0, 0];
      const games = 24;
      for (let g = 0; g < games; g++) {
        const id = await newRoom();
        await start(id);
        (await everyone(id)).forEach((m, s) => { if (m.isCopycat) counts[s]++; });
      }
      console.log("      Copycat by seat over", games, "games:", counts.join(" "));
      expect(counts.reduce((a, b) => a + b, 0)).to.eq(games);
      counts.forEach(c => expect(c).to.be.greaterThan(0));
    });
  });

  // ---------------------------------------------------------------- rounds
  describe("rounds", function () {
    it("a round needs every bundle or the deadline, and one bundle per seat", async function () {
      const id = await newRoom();
      await start(id);
      await expect(game.endRound(id)).to.be.revertedWithCustomError(game, "RoundNotOver");
      await submit(id, P[0]);
      await expect(submit(id, P[0])).to.be.revertedWithCustomError(game, "AlreadyActed");
      await expect(submit(id, outsider)).to.be.revertedWithCustomError(game, "NotSeated");
      await expect(game.endRound(id)).to.be.revertedWithCustomError(game, "RoundNotOver");
      await time.increase(61);
      await game.endRound(id); // idle seats count as "did nothing"
      await expect(submit(id, P[1])).to.be.revertedWithCustomError(game, "Resolving");
    });

    it("an idle round changes nothing but may glitch", async function () {
      const id = await newRoom();
      await start(id);
      const before = await everyone(id);
      for (const p of P) await submit(id, p);
      const out = await endRound(id);
      expect(out.copiedFace).to.eq(NONE);
      out.stations.forEach(row => expect(row).to.deep.eq([0, 0, 0]));
      expect([NONE, before.find(m => m.isCopycat)!.look]).to.include(out.glitchFace);
      expect(await everyone(id)).to.deep.eq(before);
      expect((await game.getRoom(id)).round).to.eq(2n);
    });

    it("the Copycat's copy takes a face, learns one trait and reshuffles every avatar", async function () {
      const id = await newRoom();
      await start(id);
      const before = await everyone(id);
      const cc = before.findIndex(m => m.isCopycat);
      const victim = before.findIndex(m => !m.isCopycat);
      const face = before[victim].look;
      // everyone sends a bundle of the same shape; crew asking to copy is ignored
      for (let s = 0; s < 4; s++) {
        await submit(id, P[s], { copyTarget: s === cc ? before[victim].avatar : before[cc].avatar });
      }
      const out = await endRound(id);
      expect(out.copiedFace).to.eq(face);
      // a glitch right after a copy only names a face two avatars now share
      expect([NONE, face]).to.include(out.glitchFace);

      const after = await everyone(id);
      expect(after[cc].look).to.eq(face);
      for (let s = 0; s < 4; s++) if (s !== cc) expect(after[s].look).to.eq(before[s].look);
      // exactly one trait learned, and it is right
      const learned = after[cc].known.map((v, k) => (v === UNKNOWN ? -1 : k)).filter(k => k >= 0);
      expect(learned.length).to.eq(1);
      expect(after[cc].known[learned[0]]).to.eq(before[victim].known[learned[0]]);
      // Crew knowledge is untouched
      for (let s = 0; s < 4; s++) if (s !== cc) expect(after[s].known).to.deep.eq(before[s].known);
      // the map: two of the copied face, none of the stolen-from-the-Copycat face; still a permutation
      expect(after.map(m => m.avatar).sort()).to.deep.eq([0, 1, 2, 3]);
      const map = await looks(id, P[0]);
      expect([...map].sort()).to.deep.eq(after.map(m => m.look).sort());
      after.forEach(m => expect(map[m.avatar]).to.eq(m.look));
    });

    it("a Crew player's copy request does nothing", async function () {
      const id = await newRoom();
      await start(id);
      const before = await everyone(id);
      for (let s = 0; s < 4; s++) {
        await submit(id, P[s], before[s].isCopycat ? {} : { copyTarget: before[(s + 1) % 4].avatar });
      }
      const out = await endRound(id);
      expect(out.copiedFace).to.eq(NONE);
      expect(await everyone(id)).to.deep.eq(before);
    });

    it("a copy of nobody, of an avatar that doesn't exist, or of yourself does nothing", async function () {
      const id = await newRoom();
      await start(id);
      const b = await everyone(id);
      const cc = b.findIndex(m => m.isCopycat);
      for (const target of [4, 7, 254, b[cc].avatar]) {
        if ((await game.getRoom(id)).phase !== PHASE.Playing) break;
        for (let s = 0; s < 4; s++) await submit(id, P[s], s === cc ? { copyTarget: target } : {});
        expect((await endRound(id)).copiedFace, `target ${target}`).to.eq(NONE);
        expect(await everyone(id)).to.deep.eq(b);
        if ((await game.getRoom(id)).phase === PHASE.Voting) {
          await castVotes(id, [NONE, NONE, NONE, NONE]);
          await resolveVote(id);
        }
      }
    });

    it("the server still reads only the seat->avatar mapping after a copy", async function () {
      const id = await newRoom();
      await start(id);
      const b = await everyone(id);
      const cc = b.findIndex(m => m.isCopycat);
      for (let s = 0; s < 4; s++) await submit(id, P[s], s === cc ? { copyTarget: b[(cc + 1) % 4].avatar } : {});
      await endRound(id);
      for (let s = 0; s < 4; s++) {
        const h = await game.getSeatHandles(id, s);
        expect(await euint(h.avatar, server)).to.be.within(0, 3);
        for (const x of [h.look, ...h.known]) await expect(euint(x, server)).to.be.rejected;
        for (const x of [h.isCopycat, h.canChallenge, h.challengeResult]) await expect(ebool(x, server)).to.be.rejected;
        // a host is a player like any other: it can't read anyone else's avatar
        if (s !== 0) await expect(euint(h.avatar, P[0])).to.be.rejected;
      }
      for (const x of await game.getAvatarLooks(id)) await expect(euint(x, server)).to.be.rejected;
    });

    it("the reshuffle after a copy is random (avatars can't be followed)", async function () {
      const seen = new Set<string>();
      for (let g = 0; g < 6; g++) {
        const id = await newRoom();
        await start(id);
        const b = await everyone(id);
        const cc = b.findIndex(m => m.isCopycat);
        const v = b.findIndex(m => !m.isCopycat);
        for (let s = 0; s < 4; s++) await submit(id, P[s], { copyTarget: s === cc ? b[v].avatar : NONE });
        await endRound(id);
        const a = await everyone(id);
        seen.add(a.map((m, s) => `${b[s].avatar}>${m.avatar}`).join(" "));
      }
      expect(seen.size).to.be.greaterThan(1);
    });
  });

  // ---------------------------------------------------------------- challenges
  describe("challenges", function () {
    async function challengeResult(id: bigint, seat: number) {
      const h = await game.getSeatHandles(id, seat);
      return { made: await ebool(h.challenged, P[seat]), match: await ebool(h.challengeResult, P[seat]) };
    }

    it("Crew always match; the Copycat matches only with the right bluff; only the challenger can read it", async function () {
      const id = await newRoom();
      await start(id);
      const all = await everyone(id);
      const cc = all.findIndex(m => m.isCopycat);
      const crew = [0, 1, 2, 3].filter(s => s !== cc);
      // crew[0] challenges crew[1] (truth) ; crew[1] challenges the Copycat (bluff wrong on purpose: 8 never matches)
      for (let s = 0; s < 4; s++) {
        const b: Bundle = {};
        if (s === crew[0]) { b.challengeTarget = all[crew[1]].avatar; b.challengeSlot = 1; }
        if (s === crew[1]) { b.challengeTarget = all[cc].avatar; b.challengeSlot = 2; }
        if (s === cc) b.bluff = [UNKNOWN, UNKNOWN, UNKNOWN];
        await submit(id, P[s], b);
      }
      await endRound(id);
      expect(await challengeResult(id, crew[0])).to.deep.eq({ made: true, match: true });
      expect(await challengeResult(id, crew[1])).to.deep.eq({ made: true, match: false });
      expect(await challengeResult(id, crew[2])).to.deep.eq({ made: false, match: false });
      // spent
      expect((await mine(id, crew[0])).canChallenge).to.eq(false);
      expect((await mine(id, crew[2])).canChallenge).to.eq(true);
      // nobody else can read it
      const h = await game.getSeatHandles(id, crew[1]);
      await expect(ebool(h.challengeResult, P[crew[0]])).to.be.rejected;
      await expect(ebool(h.challengeResult, P[cc])).to.be.rejected;
      await expect(ebool(h.challengeResult, server)).to.be.rejected;
    });

    it("a Copycat who copied knows one trait and can answer it truthfully", async function () {
      const id = await newRoom();
      await start(id);
      const b = await everyone(id);
      const cc = b.findIndex(m => m.isCopycat);
      const v = b.findIndex(m => !m.isCopycat);
      for (let s = 0; s < 4; s++) await submit(id, P[s], { copyTarget: s === cc ? b[v].avatar : NONE });
      await endRound(id);
      const a = await everyone(id);
      const slot = a[cc].known.findIndex(k => k !== UNKNOWN);
      const bluff = [UNKNOWN, UNKNOWN, UNKNOWN] as [number, number, number];
      bluff[slot] = a[cc].known[slot];
      for (let s = 0; s < 4; s++) {
        await submit(id, P[s], s === v ? { challengeTarget: a[cc].avatar, challengeSlot: slot } : s === cc ? { bluff } : {});
      }
      await endRound(id);
      const h = await game.getSeatHandles(id, v);
      expect(await ebool(h.challengeResult, P[v])).to.eq(true);
    });

    it("a second challenge is refused until a station HIT gives it back", async function () {
      const id = await newRoom();
      await start(id);
      const all = await everyone(id);
      const s = all.findIndex(m => !m.isCopycat);
      const other = all.findIndex((m, i) => i !== s && !m.isCopycat);
      const play = async (b: Bundle) => {
        for (let i = 0; i < 4; i++) await submit(id, P[i], i === s ? b : {});
        await endRound(id);
        const h = await game.getSeatHandles(id, s);
        return { made: await ebool(h.challenged, P[s]), can: (await mine(id, s)).canChallenge };
      };
      const target = all[other].avatar;
      expect(await play({ challengeTarget: target, challengeSlot: 0 })).to.deep.eq({ made: true, can: false });
      expect(await play({ challengeTarget: target, challengeSlot: 0 })).to.deep.eq({ made: false, can: false });
      // HIT the archery range with the right rune and good timing
      expect(await play({ station: [all[s].known[0], UNKNOWN, UNKNOWN], timed: [true, false, false] })).to.deep.eq({ made: false, can: true });
    });
  });

  // ---------------------------------------------------------------- instant challenges
  describe("instant challenges", function () {
    /** challenge now; returns what only the challenger can decrypt from the Challenged event */
    async function instant(id: bigint, seat: number, target: number, slot: number) {
      // like the site: encrypted for all three traits in advance, then the picked one is sent
      const enc = await fhevm.createEncryptedInput(gameAddr, P[seat].address).add8(target).add8(0).add8(1).add8(2).encrypt();
      const receipt = await track("challenge", game.connect(P[seat]).challenge(id, enc.handles[0], enc.handles[1 + slot], enc.inputProof));
      const ev = receipt.logs.map(l => { try { return game.interface.parseLog(l) } catch { return null } }).find(e => e?.name === "Challenged")!;
      expect(Number(ev.args.seat)).to.eq(seat);
      return { valid: await ebool(ev.args.valid, P[seat]), match: await ebool(ev.args.result, P[seat]), handle: ev.args.result as string };
    }

    it("Crew match, a Copycat with a wrong bluff doesn't, only the challenger can read it, and it's spent", async function () {
      const id = await newRoom();
      await start(id);
      const all = await everyone(id);
      const cc = all.findIndex(m => m.isCopycat);
      const crew = [0, 1, 2, 3].filter(s => s !== cc);
      // one round so the Copycat's bundle sets its bluffs (8 never matches)
      for (let s = 0; s < 4; s++) await submit(id, P[s], s === cc ? { bluff: [UNKNOWN, UNKNOWN, UNKNOWN] } : {});
      await endRound(id);
      const now = await everyone(id);

      const a = await instant(id, crew[0], now[crew[1]].avatar, 1);
      expect({ valid: a.valid, match: a.match }).to.deep.eq({ valid: true, match: true });
      const b = await instant(id, crew[1], now[cc].avatar, 2);
      expect({ valid: b.valid, match: b.match }).to.deep.eq({ valid: true, match: false });
      // nobody else can read it
      await expect(ebool(b.handle, P[crew[0]])).to.be.rejected;
      await expect(ebool(b.handle, P[cc])).to.be.rejected;
      await expect(ebool(b.handle, server)).to.be.rejected;
      // spent: a second one doesn't go through, and neither does challenging yourself
      const again = await instant(id, crew[0], now[crew[2]].avatar, 0);
      expect(again.valid).to.eq(false);
      const self = await instant(id, crew[2], now[crew[2]].avatar, 0);
      expect(self.valid).to.eq(false);
      expect((await mine(id, crew[0])).canChallenge).to.eq(false);
      expect((await mine(id, crew[2])).canChallenge).to.eq(true);
    });

    it("a Copycat who copied answers the trait it learned truthfully, even with no bluff for it", async function () {
      const id = await newRoom();
      await start(id);
      const b = await everyone(id);
      const cc = b.findIndex(m => m.isCopycat);
      const v = b.findIndex(m => !m.isCopycat);
      for (let s = 0; s < 4; s++) await submit(id, P[s], s === cc ? { copyTarget: b[v].avatar, bluff: [UNKNOWN, UNKNOWN, UNKNOWN] } : {});
      await endRound(id);
      const a = await everyone(id);
      const slot = a[cc].known.findIndex(k => k !== UNKNOWN);
      const r = await instant(id, v, a[cc].avatar, slot);
      expect({ valid: r.valid, match: r.match }).to.deep.eq({ valid: true, match: true });
    });

    it("works in round 1 (random bluffs) and a station HIT gives the challenge back", async function () {
      const id = await newRoom();
      await start(id);
      const all = await everyone(id);
      const s = all.findIndex(m => !m.isCopycat);
      const other = all.findIndex((m, i) => i !== s && !m.isCopycat);
      const cc = all.findIndex(m => m.isCopycat);
      expect((await instant(id, s, all[cc].avatar, 0)).valid).to.eq(true);
      for (let i = 0; i < 4; i++) await submit(id, P[i], i === s ? { station: [all[s].known[0], UNKNOWN, UNKNOWN], timed: [true, false, false] } : {});
      await endRound(id);
      const now = await everyone(id);
      expect(now[s].canChallenge).to.eq(true);
      expect(await instant(id, s, now[other].avatar, 2)).to.include({ valid: true, match: true });
    });

    it("only seated players, only while a round is open", async function () {
      const id = await newRoom();
      const enc = await fhevm.createEncryptedInput(gameAddr, P[0].address).add8(1).add8(0).encrypt();
      await expect(game.connect(P[0]).challenge(id, enc.handles[0], enc.handles[1], enc.inputProof)).to.be.reverted;
      await start(id);
      const o = await fhevm.createEncryptedInput(gameAddr, outsider.address).add8(1).add8(0).encrypt();
      await expect(game.connect(outsider).challenge(id, o.handles[0], o.handles[1], o.inputProof)).to.be.revertedWithCustomError(game, "NotSeated");
    });
  });

  // ---------------------------------------------------------------- stations
  describe("stations", function () {
    const at = (k: number, v: number): [number, number, number] => [0, 1, 2].map(i => (i === k ? v : UNKNOWN)) as [number, number, number];
    const ok: [boolean, boolean, boolean] = [true, true, true];

    it("HIT needs the right answer and good timing; shown publicly by avatar", async function () {
      const id = await newRoom();
      await start(id);
      const all = await everyone(id);
      const cc = all.findIndex(m => m.isCopycat);
      const [x, y, z] = [0, 1, 2, 3].filter(s => s !== cc);
      for (let i = 0; i < 4; i++) {
        const b: Bundle =
          i === x ? { station: at(0, all[x].known[0]), timed: ok } // right + timed = HIT
          : i === y ? { station: at(1, (all[y].known[1] + 1) % 8), timed: ok } // wrong = MISS
          : i === z ? { station: at(2, all[z].known[2]), timed: [true, true, false] } // late = MISS
          : {};
        await submit(id, P[i], b);
      }
      const out = await endRound(id);
      expect(out.stations[all[x].avatar]).to.deep.eq([2, 0, 0]);
      expect(out.stations[all[y].avatar]).to.deep.eq([0, 1, 0]);
      expect(out.stations[all[z].avatar]).to.deep.eq([0, 0, 1]);
      expect(out.stations[all[cc].avatar]).to.deep.eq([0, 0, 0]);
    });

    it("one station per round, and not the same one twice in a row", async function () {
      const id = await newRoom();
      await start(id);
      const all = await everyone(id);
      const s = all.findIndex(m => !m.isCopycat);
      const k = all[s].known;
      const play = async (station: [number, number, number]) => {
        for (let i = 0; i < 4; i++) await submit(id, P[i], i === s ? { station, timed: ok } : {});
        return (await endRound(id)).stations[all[s].avatar];
      };
      // a bundle that tries all three: only the first one counts
      expect(await play([k[0], k[1], k[2]])).to.deep.eq([2, 0, 0]);
      // archery again: ignored, as if it never happened
      expect(await play(at(0, k[0]))).to.deep.eq([0, 0, 0]);
      // skipping a round doesn't reset it; a bundle naming archery and the bell gets the bell
      expect(await play([k[0], UNKNOWN, k[2]])).to.deep.eq([0, 0, 2]);
      await castVotes(id, [NONE, NONE, NONE, NONE]);
      await resolveVote(id);
      // now the bell is the last one, and archery is open again
      expect(await play(at(2, k[2]))).to.deep.eq([0, 0, 0]);
      expect(await play(at(0, k[0]))).to.deep.eq([2, 0, 0]);
    });

    it("an ignored repeat can't win a challenge back", async function () {
      const id = await newRoom();
      await start(id);
      const all = await everyone(id);
      const s = all.findIndex(m => !m.isCopycat);
      const other = all.findIndex((m, i) => i !== s && !m.isCopycat);
      const k = all[s].known;
      for (let i = 0; i < 4; i++) await submit(id, P[i], i === s ? { station: at(0, k[0]), timed: ok } : {});
      await endRound(id);
      for (let i = 0; i < 4; i++) {
        await submit(id, P[i], i === s ? { station: at(0, k[0]), timed: ok, challengeTarget: all[other].avatar, challengeSlot: 0 } : {});
      }
      await endRound(id);
      expect((await mine(id, s)).canChallenge).to.eq(false);
    });

    it("a copy wipes which station everyone used last", async function () {
      const id = await newRoom();
      await start(id);
      const all = await everyone(id);
      const cc = all.findIndex(m => m.isCopycat);
      const s = all.findIndex(m => !m.isCopycat);
      const v = all.findIndex((m, i) => i !== s && !m.isCopycat);
      const b: Bundle = { station: at(0, all[s].known[0]), timed: ok };
      for (let i = 0; i < 4; i++) await submit(id, P[i], i === s ? b : i === cc ? { copyTarget: all[v].avatar } : {});
      await endRound(id);
      const now = (await mine(id, s)).avatar;
      for (let i = 0; i < 4; i++) await submit(id, P[i], i === s ? b : {});
      expect((await endRound(id)).stations[now]).to.deep.eq([2, 0, 0]);
    });
  });

  // ---------------------------------------------------------------- full games
  describe("full games", function () {
    it("Crew win: the Copycat is voted out at the first meeting", async function () {
      const id = await newRoom();
      await start(id);
      await idleRounds(id, 3);
      expect((await game.getRoom(id)).phase).to.eq(PHASE.Voting);
      const all = await everyone(id);
      const cc = all.findIndex(m => m.isCopycat);
      await castVotes(id, [0, 1, 2, 3].map(() => all[cc].avatar));
      expect((await game.getRoom(id)).phase).to.eq(PHASE.Tallying);
      await resolveVote(id);
      await settle(id);
      const r = await game.getRoom(id);
      expect(r.winner).to.eq(WINNER.Crew);
      expect(r.copycatSeat).to.eq(BigInt(cc));
      expect(r.eliminated).to.eq(BigInt(all[cc].avatar));
    });

    it("Copycat wins: an innocent is voted out", async function () {
      const id = await newRoom();
      await start(id);
      await idleRounds(id, 3);
      const all = await everyone(id);
      const innocent = all.findIndex(m => !m.isCopycat);
      await castVotes(id, [0, 1, 2, 3].map(() => all[innocent].avatar));
      await resolveVote(id);
      await settle(id);
      const r = await game.getRoom(id);
      expect(r.winner).to.eq(WINNER.Copycat);
      expect(r.eliminated).to.eq(BigInt(all[innocent].avatar));
    });

    it("Copycat wins: a split vote at round 3, then the village skips at round 6", async function () {
      const id = await newRoom();
      await start(id);
      await idleRounds(id, 3);
      const all = await everyone(id);
      await castVotes(id, [all[1].avatar, all[0].avatar, NONE, NONE]); // 1-1: nobody out
      await resolveVote(id);
      expect((await game.getRoom(id)).phase).to.eq(PHASE.Playing);
      expect((await game.getRoom(id)).round).to.eq(4n);
      await idleRounds(id, 3);
      await castVotes(id, [NONE, NONE, NONE, NONE]);
      await resolveVote(id);
      await settle(id);
      const r = await game.getRoom(id);
      expect(r.winner).to.eq(WINNER.Copycat);
      expect(r.eliminated).to.eq(BigInt(NONE));
      // settled for good
      await expect(settle(id)).to.be.rejected;
    });

    it("forged or replayed decryption proofs are refused", async function () {
      const id = await newRoom();
      await start(id);
      await idleRounds(id, 3);
      const all = await everyone(id);
      const cc = all.findIndex(m => m.isCopycat);
      await castVotes(id, [0, 1, 2, 3].map(() => all[cc].avatar));
      const r = await fhevm.publicDecrypt([...(await game.getTallyHandles(id))]);
      // claim different tallies with a real proof
      const forged = ethers.AbiCoder.defaultAbiCoder().encode(["uint8[4]"], [[4, 0, 0, 0]]);
      const honest = ethers.AbiCoder.defaultAbiCoder().decode(["uint8[4]"], r.abiEncodedClearValues)[0];
      if (forged !== r.abiEncodedClearValues) await expect(game.resolveVote(id, forged, r.decryptionProof)).to.be.rejected;
      expect([...honest].map(Number)).to.deep.eq([0, 1, 2, 3].map(a => (a === all[cc].avatar ? 4 : 0)));
      await expect(game.settle(id, r.abiEncodedClearValues, r.decryptionProof)).to.be.revertedWithCustomError(game, "WrongPhase");
      await game.resolveVote(id, r.abiEncodedClearValues, r.decryptionProof);
      await expect(game.resolveVote(id, r.abiEncodedClearValues, r.decryptionProof)).to.be.revertedWithCustomError(game, "WrongPhase");
      const wrong = ethers.AbiCoder.defaultAbiCoder().encode(["bool[4]", "uint8[4]"], [[true, true, true, true], [0, 1, 2, 3]]);
      const rev = await fhevm.publicDecrypt([...(await game.getRevealHandles(id))]);
      await expect(game.settle(id, wrong, rev.decryptionProof)).to.be.rejected;
      await game.settle(id, rev.abiEncodedClearValues, rev.decryptionProof);
      expect((await game.getRoom(id)).winner).to.eq(WINNER.Crew);
    });

    it("missed deadlines and stalls: votes close, games cancel", async function () {
      const id = await newRoom();
      await start(id);
      await idleRounds(id, 3);
      await expect(game.closeVote(id)).to.be.revertedWithCustomError(game, "RoundNotOver");
      await time.increase(61);
      await game.closeVote(id);
      // no ballots: nobody out, nothing to decrypt
      expect((await game.getRoom(id)).round).to.eq(4n);
      await expect(game.claimTimeout(id)).to.be.revertedWithCustomError(game, "NotStalled");
      await time.increase(61 + 3601);
      await game.claimTimeout(id);
      expect((await game.getRoom(id)).winner).to.eq(WINNER.Cancelled);
    });
  });

  // ---------------------------------------------------------------- stakes
  describe("stakes", function () {
    const STAKE = 100n;
    const balance = async (who: HardhatEthersSigner) => {
      const h = await token.confidentialBalanceOf(who.address);
      return h === ethers.ZeroHash ? 0n : fhevm.userDecryptEuint(FhevmType.euint64, h, tokenAddr, who);
    };
    async function fund(amounts: bigint[]) {
      const until = 2n ** 48n - 1n;
      for (let i = 0; i < 4; i++) {
        if (amounts[i] > 0n) await token.faucet(P[i].address, amounts[i]);
        await token.connect(P[i]).setOperator(gameAddr, until);
      }
    }

    it("pays the Crew in thirds when they win", async function () {
      await fund([100n, 150n, 100n, 100n]);
      const id = await newRoom(STAKE);
      expect(await balance(P[0])).to.eq(0n);
      expect(await balance(P[1])).to.eq(50n);
      await start(id);
      await idleRounds(id, 3);
      const all = await everyone(id);
      const cc = all.findIndex(m => m.isCopycat);
      await castVotes(id, [0, 1, 2, 3].map(() => all[cc].avatar));
      await resolveVote(id);
      await settle(id);
      const left = [100n, 150n, 100n, 100n].map(b => b - STAKE);
      let firstCrew = true;
      for (let s = 0; s < 4; s++) {
        let want = left[s];
        if (s !== cc) { want += firstCrew ? 134n : 133n; firstCrew = false; } // 400 = 133 * 3 + 1
        expect(await balance(P[s]), `seat ${s}`).to.eq(want);
      }
    });

    it("pays the Copycat the whole pot when it wins", async function () {
      await fund([100n, 100n, 100n, 100n]);
      const id = await newRoom(STAKE);
      await start(id);
      await idleRounds(id, 3);
      const all = await everyone(id);
      const cc = all.findIndex(m => m.isCopycat);
      const innocent = (cc + 1) % 4;
      await castVotes(id, [0, 1, 2, 3].map(() => all[innocent].avatar));
      await resolveVote(id);
      await settle(id);
      for (let s = 0; s < 4; s++) expect(await balance(P[s]), `seat ${s}`).to.eq(s === cc ? 400n : 0n);
    });

    it("won't start while someone hasn't paid; the host can kick them and they keep their money", async function () {
      await fund([100n, 100n, 40n, 100n]); // seat 2 is short: ERC-7984 moves 0
      const id = await newRoom(STAKE);
      await expect(start(id)).to.be.revertedWithCustomError(game, "StakeNotPaid").withArgs(2);
      await game.connect(P[0]).kick(id, 2);
      expect(await balance(P[2])).to.eq(40n);
      await token.faucet(P[2].address, 60n);
      await game.connect(P[2]).joinRoom(id);
      await start(id);
      expect((await game.getRoom(id)).phase).to.eq(PHASE.Playing);
    });

    it("refunds on leaving and on a stalled game", async function () {
      await fund([100n, 100n, 100n, 100n]);
      const id = await newRoom(STAKE);
      await game.connect(P[3]).leaveRoom(id);
      expect(await balance(P[3])).to.eq(100n);
      await token.connect(P[3]).setOperator(gameAddr, 2n ** 48n - 1n);
      await game.connect(P[3]).joinRoom(id);
      await start(id);
      await time.increase(60 + 3601 + 5);
      await game.claimTimeout(id);
      for (const p of P) expect(await balance(p)).to.eq(100n);
    });
  });
});
