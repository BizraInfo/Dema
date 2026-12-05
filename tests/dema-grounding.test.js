import test from "node:test";
import assert from "node:assert/strict";
import { parsePackSection, selectGrounding, groundingBlock, verifyManifest, citedIds, stripCitations, tokens } from "../packages/core/src/dema-grounding.js";

const core = parsePackSection("- [G:core.bizra] BIZRA is the ecosystem. Dema is the door. — source: README.md:1\n- [G:core.authority] Authority remains human. — source: manifest", "core");
const founder = parsePackSection("- [G:founder.goal] Mumo's goal: a sovereign, honest local companion. — source: x:1\n- [G:founder.pain.babysit] Pain: permission babysitting. — source: y:2\nnot a fact line", "founder");
const node0 = parsePackSection("- [G:node0.devices] Node0 devices: the laptop and the Galaxy Z Fold6 phone. — source: z", "node0");
const pack = { facts: [...core, ...founder, ...node0] };

test("pack facts parse with id, text, source and section; other lines are ignored", () => {
  assert.equal(founder.length, 2);
  assert.deepEqual(core[0], { id: "core.bizra", text: "BIZRA is the ecosystem. Dema is the door.", source: "README.md:1", section: "core" });
});

test("core is always in; retrieval picks the matching section facts in EN and Egyptian Arabic", () => {
  const en = selectGrounding(pack, "What is my goal?");
  assert.equal(en.core.length, 2);
  assert.equal(en.retrieved[0].id, "founder.goal");
  const ar = selectGrounding(pack, "هدفي إيه؟");
  assert.equal(ar.retrieved[0].id, "founder.goal");
  assert.equal(selectGrounding(pack, "which devices are in my node").retrieved[0].id, "node0.devices");
  assert.equal(selectGrounding(pack, "zzz qqq").retrieved.length, 0);
  assert.ok(tokens("البذرة").has("bizra") || tokens("بذرة").has("bizra"));
});

test("the block tells the model to cite and to say UNKNOWN when uncovered", () => {
  const b = groundingBlock(selectGrounding(pack, "goal"), { version: "1a" });
  assert.match(b, /version 1a/);
  assert.match(b, /UNKNOWN/);
  assert.match(b, /\[G:founder.goal\]/);
});

test("manifest hashes must match, and a missing or empty manifest is not ok", () => {
  const m = { files: [{ path: "core.md", sha256: "aa" }] };
  assert.deepEqual(verifyManifest(m, { "core.md": "aa" }), { ok: true, mismatches: [] });
  assert.equal(verifyManifest(m, { "core.md": "bb" }).ok, false);
  assert.equal(verifyManifest(m, {}).mismatches[0].got, "missing");
  assert.equal(verifyManifest({ files: [] }, {}).ok, false);
});

test("citations are collected for /why and stripped from the chat body", () => {
  const t = "You are Mumo [G:founder.who]. BIZRA is the ecosystem [G:core.bizra] [G:founder.who].";
  assert.deepEqual(citedIds(t), ["founder.who", "core.bizra"]);
  assert.equal(stripCitations(t), "You are Mumo. BIZRA is the ecosystem.");
});

test("combined citations like [G:a, G:b] are credited in /why and hidden in the chat", async () => {
  const { stripTags } = await import("../apps/cli/src/terminal-companion.js");
  const t = "No riba [G:bizra.economy, G:bizra.riba]. Seed [G:core.name; G:bizra.roots].";
  assert.deepEqual(citedIds(t), ["bizra.economy", "bizra.riba", "core.name", "bizra.roots"]);
  assert.equal(stripCitations(t), "No riba. Seed.");
  assert.equal(stripTags(t), "No riba. Seed.");
});
