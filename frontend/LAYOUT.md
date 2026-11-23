# Copycat: Frontend Layout and Asset Placement

How each screen looks and which asset goes where. Sheet positions are `(row, col)`, counted from 0 at the top left, and are **approximate until verified in code** (`src/game/tilemap.ts` holds the final indices).

Asset roots (all under `frontend/public/assets/`):
- **TOWN** = `tiles/town/tilemap_packed.png` (16px tiles, 12 cols × 11 rows, no gaps)
- **DUNGEON** = `tiles/dungeon/tilemap_packed.png` (same grid)
- **ANIMALS** = `avatars/animals/*.png` (16×16 each)
- **UI** = `ui/UIpackSheet_transparent.png` and `ui/9-slice/*`
- **SFX** = `audio/*.ogg`

---

## 1. Global look
- Dusk palette: deep navy-purple page background `#14102a`, cream text `#f3e9d2`, lantern orange `#f59e0b`, and cyan `#22d3ee` used **only** for anything encrypted.
- Pixel font: Press Start 2P for titles and buttons, VT323 for chat and body. (Confirm the OFL license.)
- All sprites are rendered with nearest-neighbor scaling at 4×. UI chrome is React and Tailwind.

---

## 2. Landing screen

```
┌──────────────────────────────────────────────────────────┐
│                  (dark forest, TOWN trees)               │
│     🌲        🌲                             🌲    🌲    │
│                                                          │
│                      C O P Y C A T                       │
│        "Someone here is wearing a stolen face."          │
│                                                          │
│                [ CONNECT WALLET ]  ← UI blue button      │
│                [ HOW TO PLAY ]     ← UI grey button      │
│                                                          │
│   ░ four DUNGEON heroes standing round a campfire ░      │
│   🔒 "Roles, votes and stakes are encrypted onchain"     │
└──────────────────────────────────────────────────────────┘
```
| Element | Asset |
|---|---|
| Background trees and grass | TOWN row 0 (trees, bushes), row 0 cols 0-2 (grass) |
| Campfire / props | TOWN props rows 8-10 (barrel, bucket, lantern-style items) |
| Heroes | DUNGEON rows 7-10 (wizard, knight, rogue, ranger) |
| Buttons | `ui/9-slice/Colored/blue.png`, `grey.png` (+ `_pressed`) |
| Click sound | SFX `select_*` |

---

## 3. Lobby

```
┌──────────────────────────────────────────────────────────┐
│  LOBBY  ·  Room #A7F2           Stake: 10 cUSDT  🔒      │
│                                                          │
│        [Slot 1]        🔥        [Slot 2]                │
│        fox portrait   campfire   deer portrait           │
│        0x12…ab  ✓                 0x9c…44  ✓             │
│                                                          │
│        [Slot 3]                  [Slot 4]                │
│        wolf portrait             (waiting…)              │
│        0x7e…10  ✓                 [ INVITE ]             │
│                                                          │
│                    [ START GAME ]  (needs 4/4)           │
└──────────────────────────────────────────────────────────┘
```
| Element | Asset |
|---|---|
| Player portraits | ANIMALS (fox, deer, wolf, bear, eagle…), one assigned per player |
| Slot frames | UI 9-slice `Outline/` panel |
| Campfire | TOWN props (or a code-drawn animated flame) |
| Lock icon | UI sheet lock icon, cyan tint |
| Player joins | SFX `toggle_*` |

---

## 4. Role reveal

```
┌──────────────────────────────────────────────────────────┐
│          (screen dims, only the card is lit)             │
│                    ┌─────────────┐                       │
│                    │  🔒  ?      │   ← face-down card    │
│                    │             │                       │
│                    └─────────────┘                       │
│              [ DECRYPT MY ROLE ] (1 wallet signature)    │
│                                                          │
│   after decrypt:   CREW   or   COPYCAT                   │
│   "Don't tell anyone."                                   │
└──────────────────────────────────────────────────────────┘
```
| Element | Asset |
|---|---|
| Card frame | UI 9-slice `Ancient/` panel |
| Role art | Crew: DUNGEON knight; Copycat: DUNGEON hooded or red-eyed figure |
| Flip animation | CSS 3D transform |
| Reveal sound | SFX `switch_*` |

---

## 5. Arena (main screen)

```
┌────────────────────────────────────────────────────────────────┐
│ ROUND 3/6   ⏱ 0:42        [🔒 SEALED]    [Inventory][Leaderboard]│
│ ┌───────┐                                                      │
│ │ radar │   🌲 🌲  ⛩fence ⛩fence ⛩fence ⛩fence  🌲 🌲        │
│ └───────┘   🌲  ┌──┬──┬──┬──┬──┬──┐  🌲                       │
│             🌲  │  │  │  │  │  │  │  🌲                       │
│                 ├──┼──┼──┼──┼──┼──┤                           │
│  🕯 lantern     │  │🧙│  │  │🛡│  │      🕯 lantern           │
│                 ├──┼──┼──┼──┼──┼──┤                           │
│             🌲  │  │  │🗡│  │  │  │  🌲                       │
│                 ├──┼──┼──┼──┼──┼──┤                           │
│                 │  │🧝│  │  │  │  │                           │
│                 └──┴──┴──┴──┴──┴──┘                           │
│             🌲 🌲  fence fence fence fence  🌲 🌲              │
├────────────────────────────────────────────────────────────────┤
│ Chat / event log                 │ [CHALLENGE] [COPY*]  [VOTE] │
│ Fox moved. Deer moved…           │ (*Copycat only)             │
└────────────────────────────────────────────────────────────────┘
```

**Layers and placement** (Phaser `ArenaScene`, 16×12 tile map at 4×, so about 1024×768):

| Layer | What | Where | Asset |
|---|---|---|---|
| 1 Ground | Grass fill over the whole map | all 16×12 tiles | TOWN (0,0) (0,1) (0,2), randomised for variety |
| 1 Ground | Dirt clearing under the board | centered 8×8 tiles | TOWN dirt rows 1-3, with corner and edge tiles for a rounded patch |
| 2 Decor | Trees and bushes ring | outer 2 tiles on every edge, denser at corners | TOWN trees (0,3)-(0,5) and the pine variants |
| 2 Decor | Fence line | just outside the dirt patch, top and bottom | TOWN fences rows 3-5, right side |
| 2 Decor | Lanterns/torches | beside the board, left and right | DUNGEON torch props |
| 2 Decor | Rocks, flowers | scattered | TOWN small props |
| 3 Board | 6×6 grid lines and highlights | centered, 1 tile per cell | code-drawn rectangles (cyan = valid move, orange = hover) |
| 4 Avatars | Four heroes | on their cells | DUNGEON rows 7-10 |
| 5 Effects | Copy glitch, lock shimmer, flicker | on avatars | code tweens |
| 6 Dusk tint | Dark blue-purple overlay with light holes | full map | code (multiply blend + radial lights at lanterns) |

**Avatar identity**
- Each player has a hero sprite and a **colored ring** under it (red, blue, green, yellow) so avatars stay distinguishable.
- **Copy** swaps the Copycat's sprite and ring color to the target's, with a 0.4s pixel-glitch tween.
- Own avatar gets a small white arrow marker, so you always find yourself.

**HUD (React, over the canvas)**
| Element | Asset |
|---|---|
| Round and timer bar | UI 9-slice `Outline/` |
| Radar minimap | code-drawn circle, 4 dots |
| Action buttons | UI `blue` (Challenge), `red` (Copy), `green` (Vote) + pressed states |
| Chat panel | UI `list.png` background, VT323 text |
| Sounds | `select_*` on click, `scroll_*` on chat, `toggle_*` on turn change |

---

## 6. Challenge dialog

```
┌─────────────────────────────┐
│ CHALLENGE  🦊 Fox           │
│ "Prove your trait."         │
│  [ ⭐ ] [ 🌙 ] [ 🔥 ] [ 💧 ] │   ← trait choices (1-bit icons)
│  [ ASK ]       [ CANCEL ]   │
│  Result: ✅ match / ❌ no   │
└─────────────────────────────┘
```
Trait icons come from the 1-bit sheet (`tiles/1bit/colored-transparent_packed.png`). The result shows **only** match or mismatch.

---

## 7. Vote screen

```
┌──────────────────────────────────────────────┐
│  WHO IS THE COPYCAT?                          │
│  🧙 Fox   🛡 Deer   🗡 Wolf   🧝 Bear          │
│   (click one — your ballot is sealed 🔒)      │
│              [ SEAL MY VOTE ]                 │
│   Waiting: 2/4 votes sealed ✉✉ □□             │
└──────────────────────────────────────────────┘
```
Sealed votes appear as envelope icons (1-bit sheet). They all open together at the tally.

---

## 8. Result and Verify

```
┌──────────────────────────────────────────────┐
│   🎉 CREW WINS   (or: COPYCAT WINS)           │
│   Fox ✔ Crew    Deer ✔ Crew                   │
│   Wolf ✖ COPYCAT   Bear ✔ Crew                │
│   Payout: 13.3 cUSDT each                     │
│   [ VERIFY THIS GAME ]   [ PLAY AGAIN ]       │
└──────────────────────────────────────────────┘

VERIFY PAGE
  ✔ Copycat was chosen by on-chain random  (tx 0x…)
  ✔ Roles decrypted publicly               (KMS proof)
  ✔ Copy log matches                       (round 3: Wolf → Deer)
  ✔ Vote tally matches                     (3 for Wolf)
  ✔ Payout matches
```
Masks "come off" with a flip animation. Verify rows use green check icons from the UI sheet.

---

## 9. Mobile (phone width)
- Canvas scales to fit width (3× or 2× scale), the board stays 6×6.
- HUD collapses into a **bottom drawer** with tabs: Chat · Actions · Players.
- Buttons are 48px tall for touch.

---

## 10. Asset gaps to resolve
| Gap | Option |
|---|---|
| No water or pond | Skip, or confirm the license of `tiles/transitions/` |
| Hero names and sheet positions | Verify while building `tilemap.ts` |
| Campfire animation | Draw a 3-frame flame in code, or find a CC0 flame sprite |
| Lock and envelope icons | Check the UI and 1-bit sheets, else draw simple ones |
| Fonts | Confirm Press Start 2P and VT323 are OFL |
