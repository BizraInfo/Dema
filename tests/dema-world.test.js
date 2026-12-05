import test from "node:test";
import assert from "node:assert/strict";
import { minimapCells, minimapLine, questLog } from "../packages/core/src/dema-world.js";

const now = Date.parse("2026-12-05T22:00:00Z");
const s = { data_mounted: true, bridge: "ready", urp_events: 85, human0: "admitted", model: "gemma4-12b", node0_closed: true, remote_write_expires_at: "2026-12-05T23:50:46.666Z" };

test("minimap: every cell from records; the remote-write proof turns amber near expiry", () => {
  const c = minimapCells(s, { nowMs: now });
  assert.deepEqual(c.map(x => x.level), ["ok", "ok", "ok", "ok", "ok", "watch"]);
  assert.equal(c[5].note, "1h50 left");
  assert.equal(minimapCells(s, { nowMs: Date.parse("2026-12-06T00:00:00Z") })[5].level, "alert");
  assert.match(minimapLine(c), /● \/data  ● kernel \(85 events\)/);
});

test("minimap with /data missing or nothing known shows alert/unknown, never green", () => {
  const c = minimapCells({ data_mounted: false, bridge: "unknown", human0: "unknown", model: "unknown", node0_closed: "unknown", remote_write_expires_at: "unknown" }, { nowMs: now });
  assert.deepEqual(c.map(x => x.level), ["alert", "unknown", "unknown", "unknown", "unknown", "unknown"]);
  assert.equal(minimapCells({}, { nowMs: now }).filter(x => x.level === "ok").length, 0);
});

test("quest log: exactly one next step, no invented progress", () => {
  const q = questLog([
    { id: "seal", title: "Seal Node0", status: "done", evidence: "NODE0_CLOSURE_RECEIPT.json" },
    { id: "cutover", title: "Cut over to the new companion", status: "blocked", owner: "Mumo", blockedBy: "qualification of the exact candidate" },
    { id: "rw", title: "Refresh the remote-write proof", status: "open", owner: "Mumo (sudo)" },
  ]);
  assert.equal(q.next.id, "rw");
  assert.equal(q.summary, "1 of 3 tracked objectives have a receipt");
  const b = questLog([{ id: "c", title: "Cutover", status: "blocked", owner: "Mumo", blockedBy: "qualification" }]);
  assert.equal(b.next.text, "Cutover is waiting on Mumo: qualification");
  assert.equal(questLog([{ id: "x", title: "X", status: "weird" }]).next.text, "Find out the state of: X");
  assert.equal(questLog([]).next, null);
});

import { snapshotFromObs, objectivesFromBrief } from "../packages/core/src/dema-world.js";

test("minimap snapshot from companion observations never upgrades unknowns", () => {
  assert.equal(snapshotFromObs({}).human0, "unknown");
  assert.equal(snapshotFromObs({}).bridge, "unknown");
  const s = snapshotFromObs({ dataMounted: true, human0: { admitted: true, state: "admitted" }, llm: { ok: true, model: "Gemma4-12B" },
    closure: { closed: true, remote_write: { expires_at_utc: "2026-12-05T23:50:46.666Z" } } });
  assert.deepEqual([s.data_mounted, s.bridge, s.human0, s.node0_closed], [true, "ready", "admitted", true]);
  assert.equal(snapshotFromObs({ human0: { admitted: null, state: "unknown" } }).bridge, "unknown");
});

test("quest objectives: receipts are done, decisions are blocked on Mumo", () => {
  const o = objectivesFromBrief({ next_step: { id: "rw", title: "Re-measure", go: "GO X", needs: "sudo" }, more_decisions: [] },
    { closure: { closed: true, source: "receipt.json", endurance: { verdict: "HEALTHY" } } });
  assert.deepEqual(o.map(x => [x.id, x.status]), [["seal", "done"], ["soak", "done"], ["rw", "blocked"]]);
});
