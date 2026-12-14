<p align="center">
  <img src="./docs/readme/banner.svg" alt="Copycat" width="560">
</p>

<p align="center">
  <b>One of them is a fake.</b><br>
  A 4-player social-deduction game where the traitor, the secret traits, the challenges and the votes are <b>encrypted onchain</b>.<br>
  Built on the Zama Protocol (FHEVM) for the Zama Developer Program, Mainnet Season 5.
</p>

<p align="center">
  <a href="https://copycat-lake.vercel.app"><b>▶ Play now</b></a> ·
  <a href="./GAMEDESIGN.md">Full rules</a> ·
  <a href="https://sepolia.etherscan.io/address/0x36f4FA56113CDE05F4177630Fd2b1B9E43836F76">Contract on Sepolia</a>
</p>

<p align="center">
  <img src="./docs/readme/gameplay.jpg" alt="Round 2 in the village: the lanterns came back on and there are two Rangers" width="860">
</p>

| | |
|---|---|
| Network | Sepolia testnet |
| Players | 4: three Crew and one secret Copycat |
| Game contract | [`0x36f4FA56113CDE05F4177630Fd2b1B9E43836F76`](https://sepolia.etherscan.io/address/0x36f4FA56113CDE05F4177630Fd2b1B9E43836F76) |
| Chip token (ERC-7984) | [`0xf83c0Bc1e01B825BB087706cb3c6b43ed069A0EA`](https://sepolia.etherscan.io/address/0xf83c0Bc1e01B825BB087706cb3c6b43ed069A0EA) |
| Full rules | [GAMEDESIGN.md](./GAMEDESIGN.md) |

---

## 1. The idea

Mafia, Werewolf and Among Us all depend on **hidden information**. A normal blockchain can't hide anything: every storage slot and every transaction is public, so a game that deals a secret traitor would give it away in the deal transaction. Onchain hidden-role games so far need a trusted dealer or server that sees everything, and that server can peek, cheat or leak.

**Copycat has no dealer.** With Zama's FHEVM the contract computes on encrypted data:

- it **picks the Copycat at random without knowing who it picked**;
- each player can decrypt **only their own role and traits**;
- stations, challenges, copies and votes are **worked out on encrypted data**;
- at the end it **reveals everything with proofs**, so anyone can check the game was fair.

---

## 2. How to play

Four villagers walk around a pixel-art village. Each wears a face, and every face has three secret traits: a **Rune**, a **Colour** and a **Number**. One villager is the **Copycat**, wearing a stolen face and knowing none of its traits.

| <img src="./frontend/public/landing/hero-0.png" alt="" height="90"> | <img src="./frontend/public/landing/hero-1.png" alt="" height="80"> | <img src="./frontend/public/landing/hero-2.png" alt="" height="80"> | <img src="./frontend/public/landing/hero-3.png" alt="" height="80"> |
|:---:|:---:|:---:|:---:|
| **Mage** | **Knight** | **Ranger** | **Brawler** |

When the Copycat copies, two heroes wear the same face, and one of them is the fake. The other villagers never see whose hands are on which hero: that link is encrypted and reshuffled after every copy.

| Action | Who | Key | What happens |
|---|---|---|---|
| Move | Everyone | WASD | Walk the village |
| Challenge | Everyone, once | C | Next to someone, ask them one trait. Checked onchain right away: in a few seconds only you see MATCH or MISMATCH |
| Station | Everyone | F | Archery (Rune), cauldron (Colour) or bell (Number). HIT or MISS shows over your head for everyone. One station per round, never the same one twice in a row. A HIT wins your challenge back |
| Copy | Copycat only | E | Take someone's face and learn one of its traits. The lanterns go out at the end of the round and everyone is scattered. Not in rounds 3 and 6, so faces never change at a meeting |
| Glitch | Automatic | | At the end of each round, the Copycat's face flickers half the time |
| Vote | Everyone | | Meetings after rounds 3 and 6. Ballots stay sealed until all are in |

| <img src="./frontend/public/landing/prop-archery.png" alt="" height="60"> | <img src="./frontend/public/landing/prop-cauldron.png" alt="" height="60"> | <img src="./frontend/public/landing/prop-bell.png" alt="" height="60"> | <img src="./frontend/public/landing/prop-well.png" alt="" height="60"> |
|:---:|:---:|:---:|:---:|
| Archery: prove your **Rune** | Cauldron: prove your **Colour** | Bell: prove your **Number** | The well: town meetings |

**Goal**
- **Crew:** find the Copycat and vote it out.
- **Copycat:** get an innocent voted out, or survive all 6 rounds.

A tie, or fewer than 2 votes, sends nobody away. Tactics for both sides are in [section 7](#7-tactics).

### Play online (4 friends)
1. Open the site, click **Play with players** and connect a wallet: MetaMask, Rabby, Coinbase or any WalletConnect wallet.
2. **Sign once** (free). This makes a small **game wallet** in your browser from that signature. The same signature always gives the same game wallet.
3. Send it **0.02 Sepolia ETH** once. It pays for every move and opens your encrypted secrets, so there are no wallet pop-ups during the game. **Withdraw** sends what's left back to you.
4. One player creates a room and shares the 4-letter room ID. The others join, and the host starts when all 4 seats are full.
5. **Stake:** *Free* (no chips), or *Custom*: each player puts in 1 to 1000 free test chips. The Crew split the pot, or the Copycat takes it all.

**Play with bots** runs the same rules offline in your browser, with no wallet.

---

## 3. Where Zama is used

| Zama feature | Used for |
|---|---|
| **Encrypted types** (`euint8`, `ebool`, `euint64`) | Roles, which wallet controls which avatar, each face's traits, the Copycat's known traits, challenge results, ballots, tallies, stakes |
| **Encrypted randomness** (`FHE.randEuint8`, `FHE.randEbool`) | Picks the Copycat, deals the faces and traits, shuffles avatars after a copy, learns a random trait on copy, rolls the glitch |
| **Encrypted inputs** (`externalEuint8` / `externalEbool` with a proof) | Every player sends **one encrypted bundle per round**, whatever they did: copy target, bluffs and station answers ride in it. A challenge is its own transaction so the verdict comes at once; its target and trait are encrypted, so the chain shows only *that* you challenged |
| **Operations on encrypted data** (`FHE.eq`, `ne`, `lt`, `select`, `and`, `or`, `not`, `add`, `rem`) | Checks station answers, compares challenge answers, applies copies, enforces the station rules, adds up votes, all without decrypting |
| **Access control** (`FHE.allow`, `allowThis`, `allowTransient`) | Each player can decrypt only their own role and traits, and only the challenger can decrypt a challenge result |
| **User decryption** (EIP-712 signature through the Zama SDK) | "Decrypt my role" and private challenge results, signed by the game wallet |
| **Public decryption with KMS proofs** (`makePubliclyDecryptable`, `checkSignatures`) | Public station HIT/MISS, the copied and glitched face, vote tallies, stake checks and the final reveal of every role, all verified onchain |
| **ERC-7984 confidential token** (OpenZeppelin Confidential Contracts) | Chips: stakes, the pot and payouts move with encrypted amounts |

### Zama in game order, and where it is in the code

Contract: `contracts/contracts/CopycatGame.sol`

| Game step | What Zama does | Function |
|---|---|---|
| 1. Staking chips | The stake moves as a confidential token, and the contract checks you paid exactly the stake without seeing the amount. Only "paid: yes or no" is made public | `joinRoom` |
| 2. Starting | The "everyone paid" answers are publicly decrypted, and the contract checks the KMS proof before dealing | `startGame` |
| 3. The deal | Encrypted randomness picks the Copycat and every face's traits | `startGame` |
| 4. Who's who | Which wallet controls which character is an encrypted shuffle, reshuffled after each copy | `_swapWithRandom` |
| 5. Each round | Every player sends one encrypted bundle: copy target, bluffs and station answers | `submitRound` |
| 6. Challenges | The moment you challenge: the target's answer (truth for Crew; known trait or bluff for the Copycat) is compared with the face's real trait, on encrypted data. Only you can open the verdict | `challenge` |
| 7. Stations | Answers are compared while encrypted. The station rule (one per round, not twice in a row) is enforced on encrypted data | `_resolveSeat` |
| 8. Copy | The copy is applied on encrypted data, and the Copycat learns one random trait, without anyone seeing which | `_finishRound` |
| 9. Glitch | An encrypted coin flip decides whether the Copycat flickers | `_finishRound` |
| 10. Public results | Only HIT/MISS, the copied face and the glitched face are made publicly decryptable | `_finishRound` |
| 11. Votes | Encrypted ballots are added up while encrypted, and totals open when every ballot is in, checked with a proof | `vote`, `closeVote`, `resolveVote` |
| 12. The end | Every role and the full character mapping are publicly decrypted, with a proof the contract checks | `resolveVote`, `settle` |
| 13. Payout | Winners are paid in the confidential token, with encrypted amounts | `_pay` |

**Who can decrypt what:** `FHE.allow` gives each player access to only their own role and traits, and gives only the challenger the result of a challenge.

Browser: `frontend/src/chain/player.ts`

| What | Function |
|---|---|
| Start Zama's SDK and load its public key once (about 50 MB) | `constructor`, `prepare` |
| Encrypt your round bundle and your vote before sending | `submitRound`, `vote`, `encrypt` |
| Private decryption ("Decrypt my role", challenge results), signed by the game wallet | `openPrivate` |
| Public decryption, with the KMS proof the contract checks | `openPublic` |

The cross-origin isolation headers that let Zama's encryption use several threads are in `frontend/vite.config.ts` and `frontend/vercel.json`.

### Free rooms and Custom rooms

The encryption is the same in both. The only difference is whether chips are involved.

| Zama feature | Free | Custom |
|---|---|---|
| Secret roles and traits | ✅ | ✅ |
| Encrypted rounds, stations, challenges and copies | ✅ | ✅ |
| Sealed votes | ✅ | ✅ |
| Proven reveal at the end | ✅ | ✅ |
| Confidential token (stake, pot, payout) | ❌ | ✅ |

- **Free:** no chips. The contract skips every token step when the stake is 0.
- **Custom:** the chips are free test tokens that the game hands out, but they really move as ERC-7984 confidential tokens. Each stake goes into the contract, and the pot is paid to the winners, with encrypted amounts. Play one Custom game to see every Zama feature at work.

### What stays secret, and what is public

| Secret (encrypted) | Public |
|---|---|
| Who the Copycat is | Avatar positions on the map |
| Which wallet controls which avatar (reshuffled after each copy) | Station HIT or MISS, per avatar |
| Every face's traits | Which face was copied and which face glitched |
| Challenge answers (only the challenger sees the result) | Vote totals, once every ballot is in |
| Individual ballots | Round, phase and timer |
| Chip balances, stakes and the pot | At the end: every role and the full avatar mapping, with proofs |

If any of the secret column were public, the game would end on the first transaction: the Copycat would be readable from storage.

---

## 4. Architecture

```
 Browser (React + Phaser)                       Sepolia
┌───────────────────────────┐  one encrypted  ┌──────────────────────────────┐
│ RainbowKit + wagmi        │  bundle / round │ CopycatGame.sol (FHEVM)      │
│  └ your wallet: connect,  │ ──────────────▶ │  lobby · deal · rounds ·     │
│    sign once, fund        │                 │  stations · copy · challenge │
│ Game wallet (burner)      │ ◀── decrypt ─── │  · votes · reveal · payout   │
│  └ signs every move       │                 └──────────────┬───────────────┘
│ Zama SDK: encrypt/decrypt │                                │ ERC-7984
└─────────────┬─────────────┘                 ┌──────────────▼───────────────┐
              │ footsteps (websocket)         │ cCHIP confidential token     │
┌─────────────▼─────────────┐                 └──────────────────────────────┘
│ Movement relay            │  passes positions by public avatar id, plus the
│ frontend/server/server.ts │  names picked in the lobby. It never sees roles,
└───────────────────────────┘  faces or traits.
```

- **Contract:** `contracts/contracts/CopycatGame.sol`, with tests in `contracts/test/CopycatGame.ts`.
- **Frontend:** `frontend/`: React, TypeScript, Vite, Tailwind and Phaser. The isometric village is drawn in code (`src/game/iso/renderIso.ts`).
- **Online match:** `frontend/src/chain/ChainMatch.ts` plays the game against the contract. `frontend/src/game/match.ts` is the offline version with bots, using the same rules.
- **Relay:** `frontend/server/server.ts`. It checks that each player is seated in the room onchain before it relays their steps.

---

## 5. Repository layout

```
copycat/
├── README.md, GAMEDESIGN.md
├── render.yaml            # the movement relay as a Render web service
├── contracts/             # Hardhat + FHEVM: CopycatGame.sol, tests, deploy script
├── docs/readme/           # the banner and screenshot in this README
└── frontend/
    ├── src/chain/         # wallet, game wallet, contract calls, online match
    ├── src/game/          # rules, bots, Phaser scene, village renderer
    ├── src/landing/       # landing page
    ├── src/pages/         # landing, online lobby, game
    ├── server/server.ts   # movement relay (also serves the built site)
    ├── server/bots.ts     # three onchain bot players, for playing alone
    └── vercel.json        # cross-origin isolation headers for Zama's encryption
```

---

## 6. Run it yourself

### Contracts
```bash
cd contracts
npm install
npx hardhat test                        # FHEVM mock: 29 tests
npx hardhat vars set PRIVATE_KEY        # hidden prompt, stored outside the repo
npx hardhat deploy --network sepolia
```
After a new deployment, update `GAME_ADDRESS` in `frontend/src/chain/config.ts`.

### Frontend
```bash
cd frontend
npm install
npm run dev        # site on http://localhost:5173, plus the movement relay on :8787
```

Optional settings go in `frontend/.env.local`, which git ignores:

| Variable | What it does |
|---|---|
| `VITE_WALLETCONNECT_PROJECT_ID` | Turns on WalletConnect and phone wallets. Get a free ID at [cloud.reown.com](https://cloud.reown.com) |
| `VITE_RELAY_URL` | Relay address when the site is hosted without it, e.g. `wss://copycat-relay.onrender.com/ws` |

**Friends on the same Wi-Fi** can't use your network address over plain `http`: browsers turn off the encryption tools there. Share an https link instead:
```bash
cloudflared tunnel --url http://localhost:5173    # prints an https://….trycloudflare.com link
```

### Play alone against 3 onchain bots
`frontend/server/bots.ts` seats three bot players in your room. Each one is a real player: its own game wallet, its own seat, its own encrypted round bundle and sealed ballot, through the same code the browser uses (Zama's Node SDK does the encryption). Bots see only what any player sees, so nobody knows who the Copycat is until the end.

```bash
# 1. in the browser: create a room, note its 4-letter ID
# 2. in frontend/:
npm run bots -- ABCD
```
- The script asks for a **passphrase**, hidden as you type. The same passphrase always gives the same three bot wallets, and their keys are never saved anywhere.
- The first time, it prints the three bot addresses. Send each about **0.02 Sepolia ETH**, and it continues by itself.
- The bots join, and when you press start in the browser, they play: they walk around, use stations, challenge, copy if one of them is the Copycat, and vote.
- They use the relay at `ws://localhost:8787/ws` (from `npm run dev`). For a hosted relay, set `RELAY_URL=wss://…/ws`.

### Deploying
- **Site:** Vercel, with the project root set to `frontend/`. Add `VITE_WALLETCONNECT_PROJECT_ID` and `VITE_RELAY_URL` in the Vercel environment settings.
- **Relay:** Render, then *New → Blueprint* and pick this repo (`render.yaml`). The free plan sleeps when idle, and the first game wakes it in about 30 to 50 seconds.
- **All in one:** `npm start` in `frontend/` builds the site and serves it together with the relay from one Node server.

---

## 7. Tactics

### 🛡 Crew
1. **Prove yourself at the stations.** You know all your traits, so take your time on the timing bar. Do it near other players so they see your HITs. A HIT also wins back a used challenge.
2. **Watch who avoids the stations.** At the start the Copycat knows **none** of its face's traits, so every station is a guess for it.
3. **Watch the last seconds of every round.** That's when the Copycat may glitch. No marker stays behind, so you have to see it happen.
4. **After the lights go out, challenge one of the two look-alikes.** The Copycat knows only one trait of the face it just stole, so it will probably fail.
5. **A copy wipes the evidence** on the copier and the person copied, because you can't tell those two apart anymore. Results on anyone else are kept.
6. **Voting.** At round 3, skip if you're unsure. At **round 6 you must vote someone**, or the Copycat wins. Vote a ✗ first, then a look-alike who missed, then one who glitched.

### 🐱 Copycat
1. **Copy early.** You start with 0 known traits, so any challenge or station catches you.
2. **Copy right before a meeting.** You get a fresh look-alike nobody has tested, and the evidence on you is wiped.
3. **Copy to erase a ✗** that someone got on you.
4. **Only use stations where it's safe.** Your role card shows which trait you know. Use that station in front of people, and try the others out of sight.
5. **Hide at the end of each round,** in case you glitch.
6. **Vote for your look-alike.** At the last meeting, a split vote is a win for you.

---

## 8. Fairness

1. **Random Copycat and faces:** drawn with encrypted randomness. Nobody, including the deployer and the relay, learns them.
2. **One bundle per round:** every seat sends the same kind of encrypted transaction each round, so nothing leaks from who sent what.
3. **Sealed votes:** ballots are added up while encrypted, and totals open only after every ballot is in.
4. **Stalled games:** if nobody moves a game on for an hour past its deadline, anyone can cancel it, and every stake is refunded.
5. **Public reveal:** at the end, every role and the full avatar mapping are publicly decrypted and verified onchain with KMS proofs.

---

## 9. Credits and license
- Art and sound credits: [`frontend/CREDITS.md`](./frontend/CREDITS.md).
- Contracts: BSD-3-Clause-Clear (see [`contracts/LICENSE`](./contracts/LICENSE)).
