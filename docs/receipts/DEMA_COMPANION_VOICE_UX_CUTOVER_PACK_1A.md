# DEMA companion cutover pack (prepared by Dema, NOT executed)

Prepared Sun 6 Dec 2026 ~00:20 GST. Nothing below has been run. Each GO counts only when **Mumo types it himself, as its own chat message**.

## 1. The GO
```
GO CUTOVER <final sha>
```
`<final sha>` is the commit that adds this file. Resolve it with:
`git -C ~/Dema-clean log -1 --format=%H ux/dema-companion-voice-1a -- docs/receipts/DEMA_COMPANION_VOICE_UX_CUTOVER_PACK_1A.md`
(a file cannot contain its own commit hash).
Branch `ux/dema-companion-voice-1a`, worktree `~/bizra-worktrees/dema-companion-voice-ux-1a`, local only (not pushed). Base: `d2b65b23`.

## 2. What cutover changes (and what it breaks)
- Only the `~/.local/bin/dema` symlink. Services (homebase :3000, Genesis bridge :4301, llama :8080) are untouched.
- **It breaks a seal binding:** `NODE0_CLOSURE_RECEIPT.json` names `installed_source.commit = 9aeddf0f…`. After cutover the installed source no longer matches, so Node0's closure needs a fresh measurement or an explicit amendment. That is Mumo's call.
- Voice needs `~/.local/share/dema-voice/` (venvs and models in user space). They are outside the release and stay where they are.

## 3. Install steps (run only after the GO)
```bash
SHA=$(git -C ~/Dema-clean log -1 --format=%H ux/dema-companion-voice-1a -- docs/receipts/DEMA_COMPANION_VOICE_UX_CUTOVER_PACK_1A.md)
R=~/.local/share/bizra/releases/dema-companion-return-1a-${SHA:0:8}
mkdir -p "$R/Dema" && git -C ~/Dema-clean archive "$SHA" | tar -x -C "$R/Dema"
(cd "$R/Dema" && NODE_ENV=test node --test tests/dema-companion-brief.test.js)   # gate: must be 0 fail
(cd "$R/Dema" && find . -type f -print0 | sort -z | xargs -0 sha256sum > ../SHA256SUMS)
ln -sfn "$R/Dema/bin/dema" ~/.local/bin/dema.next && mv -T ~/.local/bin/dema.next ~/.local/bin/dema
readlink -f ~/.local/bin/dema      # expect …/dema-companion-return-1a-${SHA:0:8}/Dema/bin/dema
```

## 4. Rollback (about 1 second)
```bash
ln -sfn ~/.local/share/bizra/releases/dema-companion-life-1a-9aeddf0f-sat-converged-4b7a5cc2/Dema/bin/dema ~/.local/bin/dema.prev \
  && mv -T ~/.local/bin/dema.prev ~/.local/bin/dema
```
For the old screen in one session, without a rollback: `DEMA_CLASSIC=1 dema`.

## 5. 15-minute acceptance script (Mumo, as first user)
Before cutover, try the preview: `node ~/bizra-worktrees/dema-companion-voice-ux-1a/bin/dema`
1. (1 min) Open it. It should greet you by name, remember your last question, and show the state in plain words, with **one** next step. You should see no AMBIGUOUS, no usage errors and no receipt dumps.
2. (2 min) Ask: `What is preventing me from continuing my research, and how should I proceed?` You should get every open decision in urgency order and exactly one "Next:".
3. (2 min) Ask the same thing in Egyptian Arabic. The reply should be in Egyptian dialect, with numbers and times on the correct side.
4. (1 min) `/why`: every line should carry V/D/U and a source path.
5. (1 min) `decisions`: you should see 4 items, each with its exact unlock phrase.
6. (1 min) `/lease`: it should show DRAFT — NOT ACTIVE.
7. (3 min) `/voice on`, then ask anything. You should hear the answer (English: Kokoro; Arabic: NAMAA or Piper). Then `/listen 6` and speak. Your words should appear and get answered.
8. (1 min) Stop the local model (`systemctl --user stop llama-gemma4-12b`) and ask again. It should say honestly that the model is down, answer from verified facts, and tell you how to start it. Restart the model afterwards.
9. (1 min) `/quit`, then reopen. It should remember what you asked.
10. (2 min) Verdict: accept means typing `GO CUTOVER <final sha>`; reject means saying what felt wrong.

## 6. Other GO strings waiting on Mumo (only he can type them)
- `GO NODE0-REMOTE-WRITE-REMEASURE` (wording proposed by Dema; the measurement needs sudo; proof expires 03:50 GST Sun 6 Dec)
- `GO: admit HUMAN-0 to NODE0 without founder bypass under sha256:6200ffda3adb3e2848c2fe7913ebb32f2f5bdda4df0b7acc11c943e6c45aa872` (verbatim from the Genesis bridge log)
- `GO GATEWAY-REDIRECT-FAILCLOSED-1A`
- `GO UX-MISSION-LEASE-24H` (activates the draft mission lease; wording proposed by Dema)

## 7. Evidence at preparation time (tags: V verified, D from a record, A assumption, U unknown)
- Code under test: `90440ed4` (companion + voice). run4, the heat-safe full suite in 14 batches on `39d61d9b`: 10,838 tests, 10,833 pass, 1 fail, 4 skip, 0 cancelled. Max package temperature 100 °C, 3 cooling pauses (V).
- The only failure is NCG-01 (`tests/node0-closure-invariants-gate.test.js`). It is a baseline failure that also happens on `d2b65b23`, because the test reads the live closure ledger, which has been CLOSED since the seal (V).
- `39d61d9b` → `90440ed4` changes only `renderWhy` (it now wraps to the terminal width). The targeted rerun `tests/dema-companion-brief.test.js` on `90440ed4` gave 12 pass, 0 fail (V). The commit that adds this file touches docs only.
- Acceptance on `90440ed4`: English first word 0.77 s, 2.2 s total; Egyptian Arabic first word 0.51 s, 2.4 s total, on local Gemma4-12B (V, one run each; LLM output is statistical).
- Voice (V): Kokoro EN warm RTF 0.167; Piper ar_JO RTF 0.105 (the default Arabic voice); Whisper turbo GPU 0.17–0.25 s warm; NAMAA Egyptian on CPU warm RTF 2.93 (opt-in `DEMA_VOICE_AR=namaa`, not live-speed).
- Not proven: real-terminal rendering (screens are pty captures rendered with pyte and Chrome); Mumo's own judgement (the 15-minute script exists for that) (U).
