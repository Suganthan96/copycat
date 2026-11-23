# Copycat: Game Design

Single source of truth for rules, phases and encrypted state. The technical background is in [README.md](./README.md).

## 1. Concept

Four players enter an arena as anonymous avatars. **One of them is secretly the Copycat**, an impostor who can copy another player's appearance. The three **Crew** members must work out who the Copycat is before the rounds run out. The roles and votes are encrypted onchain, so no server or player can cheat.

| | |
|---|---|
| Players | 4 (MVP). Scales to 5-6 with a second Copycat. |
| Roles | 1 Copycat, 3 Crew |
| Genre | Social deduction |
| Length | About 8-10 minutes |
| Stake | Equal entry stake in an ERC-7984 token |

## 2. Roles

### Crew (3)
- Move around the grid.
- Observe other avatars.
- **Challenge** another player to prove their secret trait.
- Chat, accuse and vote.
- **Win:** vote out the Copycat.

### Copycat (1)
- Move like a normal player to blend in.
- **Copy** another avatar (limited uses): the Copycat's avatar looks identical to the target's, and the Copycat can read **one** of that target's traits.
- Bluff and steer suspicion onto an innocent.
- **Win:** an innocent is voted out, or the rounds run out without a correct vote.

## 3. Match flow

| Phase | What happens | Encrypted? |
|---|---|---|
| **1. Lobby** | 4 players join and stake | Stake is encrypted (ERC-7984) |
| **2. Deal** | The contract picks the Copycat and gives each player an avatar and a secret trait | Role, avatar mapping and trait are all encrypted |
| **3. Reveal-to-self** | Each player decrypts their own role via a wallet signature | Only the owner can read it |
| **4. Rounds (N = 6)** | Each round, every player submits a move, or a dummy move. Avatars shift on the grid. The Copycat may Copy. A random glitch may flicker one avatar. | Moves are encrypted inputs; positions are public after resolving |
| **5. Challenge** | A player may challenge another (once per player). The target answers about their trait. The contract returns **match / mismatch** only. | Trait stays encrypted; only the result bit is released |
| **6. Vote** | Everyone casts a sealed ballot | Encrypted ballots, tallied homomorphically |
| **7. Reveal** | The contract publicly decrypts roles, the Copy log and the tally. Payout follows. | Public, on purpose, to make the game verifiable |

Chat is off-chain and open during phases 4-6.

## 4. Mechanics in detail

### 4.1 Deal
- `copycatIndex = rand % 4`, computed under encryption.
- Each player gets `isCopycat = eq(copycatIndex, myIndex)` with ACL access for them only.
- Each player gets a random secret trait (a symbol from a set of 8) and an avatar id.

### 4.2 Movement
- The grid is 6×6 with obstacles. Moves are up, down, left, right or stay.
- **Every player submits every round.** This stops observers linking a transaction sender to an avatar by who acts.
- The avatar mapping is encrypted, so you see avatars move but not which wallet controls which.

### 4.3 Copy (Copycat only)
- Limited to **1 use** in the MVP.
- The contract sets `appearance[copycat] = select(isCopycatCaller, appearance[target], appearance[copycat])`.
- The Copycat also gets ACL access to **one** of the target's traits.
- **Counterplay:** a "glitch" flicker appears on the copied avatar with a random chance, so the Copycat is never perfectly invisible.

### 4.4 Challenge
- Challenger picks a target and a trait slot.
- The target answers with an encrypted claim.
- The contract computes `match = eq(claim, trueTrait)` and releases only that bit to the challenger.
- The Copycat knows only the traits they copied. Challenging a trait the Copycat has not seen is the Crew's main way to catch them.

### 4.5 Vote
- Ballots are `euint8` indexes of the accused, encrypted client-side.
- The contract tallies with `add` and `eq` and releases only the outcome (who was eliminated and whether it was the Copycat).
- Ties: no elimination, and the Copycat gains a round. The game ends at the round limit.

### 4.6 Win conditions
- **Crew win:** the Copycat is voted out.
- **Copycat wins:** an innocent is voted out, or the round limit is reached without catching them.

### 4.7 Payout
- The pot is the sum of the stakes (confidential).
- The winners split it equally: 3 Crew, or the Copycat alone.
- **Risk-reward check:** with equal stakes the Copycat takes the whole pot on a win, which compensates for how hard the role is. Tune this in playtests.

## 5. Encrypted state summary

| Variable | Type | Who can decrypt | When released publicly |
|---|---|---|---|
| `isCopycat[player]` | `ebool` | The player | Game end |
| `avatarOf[player]` | `euint8` | The player | Game end |
| `appearance[avatar]` | `euint8` | No one (the Copycat's Copy is a `select`) | Game end |
| `trait[player]` | `euint8` | The player (+ a Copycat who copied them) | Game end |
| `ballot[player]` | `euint8` | Nobody | Tally only |
| `stake / pot` | ERC-7984 balance | The owner | Payout |

## 6. Fairness guarantees

- The Copycat is chosen by `FHE.randEuint8`, so no dealer exists.
- Votes cannot be seen early, which prevents bandwagoning and bribery.
- Everything is revealed at the end and can be re-checked on the **Verify Game** page.

## 7. Anti-stall and edge cases

| Case | Handling |
|---|---|
| A player stops submitting moves | After a block-timestamp deadline, a dummy move is applied and the player loses a stake share |
| A player never votes | Counts as abstain |
| Tie vote | No elimination. The Copycat survives this round. |
| A player leaves | The game is cancelled before the deal (refund) or forfeited after it |
| Wallet reveals identity by timing | Rounds close on a fixed deadline, not first-come order |

## 8. UI plan (top-down pixel-art arena)

**Screens**
1. **Landing:** the pitch and a "Connect wallet" button.
2. **Lobby:** player slots, stake amount and a "Start" button.
3. **Role reveal:** a "Decrypt my role" action (one signature), then a dramatic reveal card.
4. **Arena:**
   - Top-down tile map with 4 avatars
   - Radar/minimap
   - Round counter and timer
   - Challenge button, Copy button (Copycat only), chat panel
   - Proximity/event log
5. **Vote:** pick an avatar and cast a sealed ballot.
6. **Result and Verify:** the roles are revealed and the page checks them against the chain.

**Art direction:** top-down 16×16 pixel-art village-clearing arena (Kenney Tiny Town / Tiny Dungeon), readable avatars with distinct mask colors, a dusk tint with lantern glows, and a glitch effect for Copy. Top-down was chosen over isometric for readability and build speed; isometric is a stretch goal. Use only CC0 or licensed art and list credits in `frontend/CREDITS.md`. The asset list is in the README.

**UX rule:** encryption must feel invisible. One wallet signature to decrypt, a "sealed" lock icon on hidden items, and plain-language status.

## 9. Scope

**MVP (must ship)**
- 4 players, 1 Copycat, a 6×6 grid
- Copy (1 use), Challenge, sealed Vote
- ERC-7984 stake and payout
- Reveal and Verify page
- Tests, README, demo

**Stretch**
- A second Copycat for 6 players
- Extra abilities (freeze, swap)
- Replay viewer
- Spectator mode
- A cosmetic NFT or leaderboard

## 10. Demo script (3 minutes)

1. **0:00-0:30:** The problem: hidden-role games need a trusted dealer on a public chain.
2. **0:30-1:00:** Show the lobby, the stake and the "decrypt my role" step.
3. **1:00-2:15:** A live round: movement, Copy, Challenge and the vote.
4. **2:15-2:45:** The reveal and the Verify page.
5. **2:45-3:00:** Why FHE makes this possible, and what's next.

## 11. Open questions
- Does the Challenge need a second step so the target can't just lie? The idea is to have the answer proven against the stored trait.
- How strong should the Copy glitch be? Playtest it.
- Is a single round of voting enough, or should there be a discussion round and a second vote?
