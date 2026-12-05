# Dema Grounding Pack 1A

A versioned, source-cited knowledge pack that the companion loads at start (`apps/cli/src/companion-pack.js`). It is not a fine-tune: the model stays replaceable and the pack is the durable part.

- `core.md` is always in context. `bizra.md`, `node0.md` and `founder.md` are retrieved per question by a deterministic word-overlap score (`packages/core/src/dema-grounding.js`).
- `MANIFEST.json` pins each file by sha256. If a hash does not match, the pack is not used and `/why` says so.
- Every line has the form `- [G:id] fact — source: where it came from`. Answers cite `[G:id]`; the tags are hidden in the chat body and listed in `/why`.
- Lines Mumo approves through `/reflect` + `APPROVE <id>` go to `~/.dema/companion/memory.md` and are retrieved like pack facts. Dema never edits these files itself.
- Rules: no family details; prefer UNKNOWN over guessing; no invented scores.
- Changing a section means re-hashing it in MANIFEST.json. That is a reviewed repo commit, never a runtime write.
