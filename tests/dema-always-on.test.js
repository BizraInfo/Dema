import test from "node:test";
import assert from "node:assert/strict";
import { presencePhase, stateSnapshot, wokeEntry, resumeLine, snapshotDiff, shouldSpeak } from "../packages/core/src/dema-always-on.js";

const ready = { at: Date.parse("2026-12-06T19:14:40Z"), dataMounted: true,
  bridge: { ready: true, root: "sha256:041d6159", events: 85, human0: true },
  llama: { ok: true, model: "gemma4-12b" }, closure: { closed: true, rwExpiresAt: "2026-12-05T23:50:46.666Z" } };

test("simulated boot with /data missing: UNKNOWN everywhere it matters, never a false state", () => {
  const p = { ...ready, dataMounted: false, bridge: { ready: true, root: "sha256:50962ca7", events: 0, human0: false } };
  const s = stateSnapshot(p);
  assert.equal(s.data_mounted, false);
  assert.equal(s.human0, "unknown");
  assert.equal(s.urp_root, "unknown");
  assert.equal(s.node0_closed, "unknown");
  assert.equal(presencePhase(p).phase, "waiting");
  assert.ok(presencePhase(p).waitingFor.includes("/data not mounted"));
});

test("mount state unreadable is unknown, not mounted", () => {
  assert.equal(stateSnapshot({ ...ready, dataMounted: null }).human0, "unknown");
  assert.ok(presencePhase({ ...ready, dataMounted: null }).waitingFor.includes("/data mount state unknown"));
});

test("mocked bridge not ready: waiting, and HUMAN-0 stays unknown", () => {
  const p = { ...ready, bridge: { ready: false } };
  assert.deepEqual(presencePhase(p), { phase: "waiting", waitingFor: ["Genesis bridge not ready"] });
  assert.equal(stateSnapshot(p).human0, "unknown");
  assert.deepEqual(presencePhase({ ...ready, bridge: null }).waitingFor, ["Genesis bridge unreachable"]);
  assert.deepEqual(presencePhase({ ...ready, llama: null }).waitingFor, ["local model unreachable"]);
});

test("empty journal over a mounted /data is unknown, not 'not admitted'", () => {
  assert.equal(stateSnapshot({ ...ready, bridge: { ready: true, events: 0, human0: false } }).human0, "unknown");
  assert.equal(stateSnapshot({ ...ready, bridge: { ready: true, events: 85, human0: false } }).human0, "not admitted");
});

test("the woke-up entry is correct and carries zero authority", () => {
  const e = wokeEntry(ready, { bootAt: Date.parse("2026-12-06T19:13:00Z") });
  assert.equal(e.kind, "presence_woke");
  assert.equal(e.at, "2026-12-06T19:14:40.000Z");
  assert.equal(e.boot_at, "2026-12-06T19:13:00.000Z");
  assert.equal(e.phase, "awake");
  assert.deepEqual(e.waiting_for, []);
  assert.equal(e.snapshot.human0, "admitted");
  assert.equal(e.snapshot.urp_events, 85);
  assert.equal(e.snapshot.model, "gemma4-12b");
  assert.match(e.authority, /^none/);
  const d = wokeEntry({ ...ready, llama: null }, { timedOut: true });
  assert.equal(d.phase, "woke_degraded");
  assert.equal(d.snapshot.model, "unknown");
});

test("resume line says since when and what changed", () => {
  const e = wokeEntry(ready);
  const same = resumeLine(e, stateSnapshot(ready), { fmt: () => "23:14" });
  assert.equal(same.text, "I'm awake since 23:14. Nothing has changed since.");
  const later = stateSnapshot({ ...ready, bridge: { ...ready.bridge, events: 86 } });
  const r = resumeLine(e, later, { fmt: () => "23:14" });
  assert.equal(r.changes.length, 1);
  assert.match(r.text, /URP events 85 → 86/);
  assert.match(resumeLine(null, later).text, /not running in the background/);
  assert.deepEqual(snapshotDiff({}, {}), []);
});

test("greeting is off by default, needs audio, and respects quiet hours", () => {
  assert.equal(shouldSpeak({}), false);
  assert.equal(shouldSpeak({ enabled: true, audioAvailable: false, hour: 12 }), false);
  assert.equal(shouldSpeak({ enabled: true, audioAvailable: true, hour: 12 }), true);
  assert.equal(shouldSpeak({ enabled: true, audioAvailable: true, hour: 2 }), false);
});
