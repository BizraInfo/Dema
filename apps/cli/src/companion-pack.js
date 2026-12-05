// Grounding Pack loader (I/O edge). Reads grounding/pack-1a, checks every file against
// MANIFEST.json sha256, and adds Mumo-approved memory lines (~/.dema/companion/memory.md).
// A hash mismatch means the pack is NOT used (the companion says so in /why) — never a silent load.
import { readFileSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { parsePackSection, verifyManifest } from "../../../packages/core/src/dema-grounding.js";
import { PATHS } from "./companion-gather.js";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
export const PACK_DIR = process.env.DEMA_GROUNDING_PACK_DIR || join(REPO, "grounding", "pack-1a");
const sha = buf => createHash("sha256").update(buf).digest("hex");

export function memoryFacts(file = join(PATHS.companionHome, "memory.md")) {
  if (!existsSync(file)) return [];
  let text = ""; try { text = readFileSync(file, "utf8"); } catch { return []; }
  return text.split("\n").map((l, i) => {
    const m = l.match(/^-\s+(.+?)\s*\(proposal ([0-9a-f]{8})\)\s*$/);
    return m ? { id: `memory.${m[2]}`, text: m[1], source: `${file}:${i + 1} (approved by Mumo)`, section: "memory" } : null;
  }).filter(Boolean);
}

let cached = null;
export function loadPack({ dir = PACK_DIR, fresh = false } = {}) {
  if (cached && !fresh && cached.dir === dir) return cached;
  const mf = join(dir, "MANIFEST.json");
  let manifest = null; try { manifest = JSON.parse(readFileSync(mf, "utf8")); } catch { manifest = null; }
  if (!manifest) { cached = { dir, ok: false, reason: "manifest missing or unreadable", facts: memoryFacts(), version: null, files: [] }; return cached; }
  const hashes = {}; const texts = {};
  for (const f of manifest.files ?? []) {
    try { const buf = readFileSync(join(dir, f.path)); hashes[f.path] = sha(buf); texts[f.path] = buf.toString("utf8"); } catch { /* missing → mismatch */ }
  }
  const check = verifyManifest(manifest, hashes);
  const facts = check.ok ? (manifest.files ?? []).flatMap(f => parsePackSection(texts[f.path], f.section)) : [];
  cached = { dir, ok: check.ok, reason: check.ok ? null : "hash mismatch", mismatches: check.mismatches, version: manifest.version ?? null,
    files: (manifest.files ?? []).map(f => ({ path: f.path, section: f.section, sha256: f.sha256 })), facts: [...facts, ...memoryFacts()] };
  return cached;
}
