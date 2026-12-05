# DEMA MMO Wisdom 1A: twenty years of online-world design, applied honestly

Status: design note on the local branch `ux/dema-companion-voice-1a`. Written by Dema on Sun 6 Dec 2026, at Mumo's request (01:41 GST).
Rule: these are UX patterns, not decoration. Game-world words are optional flavour, never the core. Dema never fakes XP, levels, scores, counters or progress bars. Every "achievement" is a real receipt.
Tags: V verified, D from a record, A design inference, U unknown.

## Why games
MMOs solved, at scale and for decades, the problems in Mumo's pain list:
- "u keep me stuck in unknown state , without evewn a guidence"
- "DEMA is still a command interface"
- "ui made me hate to write dema name in the terminal"
- "stupid babysiting each few min"
- the wish for a "bonded long live honest companion" with a persona that remembers ("you find your own main characters in the same last mind of the same memory")

Players return to a living world, always know their next objective, learn the game in a safe starter zone, and trust a combat log that shows exactly what happened.

## The patterns

| # | Pattern | Source game(s) | Mumo's pain it answers | How Dema does it honestly | Status |
|---|---|---|---|---|---|
| 1 | **Persistent world / "while you were away"** | WoW rested state and mailbox; EVE skill queue; Minecraft chunks that keep their state | Waiting for him to "activate her"; cold starts | The `dema-always-on` daemon wakes at boot, waits for /data, the kernel and the brain, and journals a `presence_woke` snapshot. When `dema` opens it says "I'm awake since HH:MM" and lists only the changes measured between snapshots. If nothing changed, it says so. | **Built in 1A** (`dema-always-on.js`; daemon and units not installed) |
| 2 | **Quest log + one tracked objective** | WoW quest tracker; Guild Wars 2 personal story; Elden Ring markers | "stuck in unknown state … without guidance" | `questLog()` lists the tracked objectives with real status (done = has a receipt, blocked = names its owner and blocker, unknown = says so) and exactly one next step. There are no percentages. | **Built in 1A** (`dema-world.js`) |
| 3 | **Minimap** | WoW and FFXIV minimap; Minecraft F3 / compass | Not knowing where Node0 stands | One line: `● /data ● kernel (85 events) ● brain ● HUMAN-0 ● seal ◐ rw-proof (1h50 left)`. Each dot comes from a live probe or a record. `?` means unknown and is never painted green. | **Built in 1A** (`minimapCells/minimapLine`) |
| 4 | **Tutorial zone / first five minutes** | WoW starting zones; Minecraft's first night; Portal's teaching rooms | The bad first-run screen | The first open greets him by name, shows one plain sentence of state, one next step and one suggested question. No menus, no command list. `/help` exists, but nobody is forced through it. | Partly built (companion home); a guided first-run is proposed |
| 5 | **Character sheet** | WoW character pane; Skyrim stats; Baldur's Gate journal | "bonded … same memory" | The founder section of the Grounding Pack plus `~/.dema/companion/memory.md` is what Dema knows about Mumo, each line with its source. `/why` shows it. `/reflect` proposes changes as diffs that he approves by typing `APPROVE <id>`. | **Built in 1A** (pack + `/reflect`) |
| 6 | **Combat log** | WoW combat log; EVE logs; raid parsers | False claims ("admitted" when nothing happened) | `/why` shows every fact with its tag and source and every [G:] citation. The footer counts real action-log entries. The claim filter removes unbacked effect claims, and every Q&A is journalled. | Built (P0 + 1A journalling) |
| 7 | **World map** | WoW world map; Minecraft maps | Not seeing the whole estate | Proposed: a `/map` view of Node0 services, models, devices (laptop + Fold6) and the sealed missions, read only from records. | Proposed |
| 8 | **Party and raid roles** | WoW tank/healer/DPS; FFXIV duty roles | Agents tripping over each other; authority leakage | Party: Mumo (the only one who authorizes), Dema (companion, read-only presence), Codex (repo builder in its own tree), Grok Bot (verifier and writer), pi (helpers). Roles are named in the pack. No member can consent for another, and a GO is valid only when Mumo types it to the owner. | Documented; enforced only by the truth gate today (A) |
| 9 | **Guild / Majlis governance** | EVE CSM; guild officers; the shura and majlis tradition | Decisions without the founder | Consequential decisions stay with the human (authority_delta 0). Future multi-node governance should be a Majlis of humans, not of agents. | Principle only |
| 10 | **Achievements = receipts** | Xbox achievements; WoW feats | Fake greens and invented scores | An achievement appears only when a signed or hashed receipt exists, for example "Node0 sealed 04:00 GST 5 Dec (closure receipt c493f0f8…)" or "72 h soak HEALTHY". Today the receipts are unsigned, so they are shown as D, not V. There is no XP. | Proposed (display from existing receipts only) |
| 11 | **Sandbox vs survival world** | Minecraft creative vs survival; test realms and PTR | Fear of breaking the live Node0 | Sandbox = an isolated branch, worktree or `/tmp` home where Dema may build freely. Survival = installed binaries and /data, which change only by GO. The companion labels which world a proposal touches. | Practice in place; label proposed |
| 12 | **Save points and respawn** | Dark Souls bonfires; Minecraft beds; game autosave | Fear of an irreversible change | Every GO-gated change ships with a rollback: the cutover symlink swap (about 1 s), and unit files with a disable-and-remove script. The companion will name the save point before any proposal. | Rollbacks written (cutover pack, presence install) |
| 13 | **Companion pet / NPC memory** | WoW hunter pets; Skyrim followers; Stardew villagers remembering you | "bonded long live honest companion" | Dema remembers his last question and session, the answered Q&A (journalled now) and approved memory lines. It never pretends to remember what is not on disk. | Built (journal + memory) |

## Anti-patterns refused
- XP bars, levels, streaks or "Ihsan scores" that are not measurements (no-fake-scores rule).
- Loot-box dopamine, nagging notifications, and greetings at 3 a.m. (the presence voice is off by default and respects quiet hours).
- NPCs who lie for immersion. Dema says UNKNOWN.

## What 1A implements (with tests)
1. "While you were away": `presencePhase`, `stateSnapshot`, `wokeEntry`, `resumeLine` (tests/dema-always-on.test.js).
2. Quest log with one next step: `questLog` (tests/dema-world.test.js).
3. Minimap state line: `minimapCells`, `minimapLine` (tests/dema-world.test.js).
