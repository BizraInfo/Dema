// P0 red-first regression (Sun 6 Dec 2026, 00:54 GST): in preview 40118c89 Mumo typed two GO phrases into
// the companion chat. They went to the local model as ordinary chat, the model's reply could assert
// effects (e.g. "HUMAN-0 admitted") and the footer still said "no actions taken" from a hard-coded string.
// The companion had also read HUMAN-0 from a stale boot banner (bridge started 23:13:09, /data mounted
// 23:14:30), so it showed a phantom "not admitted" decision. These tests freeze the constitutional seam.
import test from "node:test";
import assert from "node:assert/strict";
import {
  AUTHORITY_STATES, routeInput, human0FromRealm, authorityState, claimFilter, actionFooter, authorityStateBlock,
} from "../packages/core/src/dema-companion-truth-gate.js";
import { buildCompanionBrief, companionSystemPrompt } from "../packages/core/src/dema-companion-brief.js";

const HUMAN0_GO = "GO: admit HUMAN-0 to NODE0 without founder bypass under sha256:6200ffda3adb3e2848c2fe7913ebb32f2f5bdda4df0b7acc11c943e6c45aa872";
const realmAdmitted = { human: { human_id: "HUMAN-0", admitted_at_seq: 1, consent_receipt_hash: "sha256:79ed240a9b11fae0992198d7a1ab37bcf8f0d408afbec11e32277c08fda2112c" }, urp: { events_applied: 85 } };
const realmEmpty = { human: null, urp: { events_applied: 0 } };

test("the six authority states are fixed and ordered", () => {
  assert.deepEqual([...AUTHORITY_STATES], ["consent_received", "admitted", "executing", "verified", "refused", "unknown"]);
});

test("a typed GO is routed to its authority owner, never to the model", () => {
  for (const line of ["GO NODE0-REMOTE-WRITE-REMEASURE", HUMAN0_GO + ".", "  go cutover 40118c89", "GO GATEWAY-REDIRECT-FAILCLOSED-1A", "GO UX-MISSION-LEASE-24H"]) {
    const r = routeInput(line);
    assert.equal(r.route, "authority", line);
    assert.ok(r.owner && r.owner.length > 10, "names the deterministic owner");
    assert.equal(r.sent_to_model, false);
  }
  assert.equal(routeInput("where do we stand overall in node0").route, "chat");
  assert.equal(routeInput("what does GO mean here?").route, "chat");
});

test("HUMAN-0 comes from the authoritative realm, never from a boot banner", () => {
  assert.deepEqual(human0FromRealm(realmAdmitted, "GET http://127.0.0.1:4301/api/realm"),
    { admitted: true, state: "admitted", seq: 1, receipt: realmAdmitted.human.consent_receipt_hash, source: "GET http://127.0.0.1:4301/api/realm" });
  // An empty replay (0 events) is "store not visible", not "not admitted" (mount-order, 2026-12-05).
  assert.equal(human0FromRealm(realmEmpty, "x").admitted, null);
  assert.equal(human0FromRealm({ human: null, urp: { events_applied: 85 } }, "x").admitted, false);
  assert.equal(human0FromRealm(null, "x").state, "unknown");
  assert.equal(human0FromRealm(null, "x").admitted, null);
});

test("authority state is derived only from records; a typed phrase alone proves nothing", () => {
  assert.equal(authorityState("human0", { human0: human0FromRealm(realmAdmitted, "r") }).state, "admitted");
  assert.equal(authorityState("human0", { human0: human0FromRealm(null, "r") }).state, "unknown");
  const now = Date.parse("2026-12-05T20:54:00Z");
  const rwOld = { remote_write: { observed_at_utc: "2026-12-04T23:50:46.666Z", expires_at_utc: "2026-12-05T23:50:46.666Z", verdict: "NO_EXTERNAL_WRITE_PATH" } };
  const s = authorityState("rw", { closure: rwOld, now, typedAt: Date.parse("2026-12-05T20:53:45Z") });
  assert.equal(s.state, "unknown", "typing GO did not create a new measurement");
  assert.match(s.detail, /no new measurement/i);
  const rwNew = { remote_write: { ...rwOld.remote_write, observed_at_utc: "2026-12-05T20:58:00Z" } };
  assert.equal(authorityState("rw", { closure: rwNew, now, typedAt: Date.parse("2026-12-05T20:53:45Z") }).state, "verified");
});

test("the claim filter strips effect claims that no record backs (EN + Egyptian Arabic)", () => {
  const states = { human0: "unknown", rw: "unknown", cutover: "unknown" };
  for (const bad of [
    "Done — HUMAN-0 is now admitted to NODE0.",
    "You have been admitted as HUMAN-0.",
    "The remeasure was executed and the proof is verified.",
    "I've granted the permit and recorded your consent.",
    "تمام، اتقبلت كـ HUMAN-0 خلاص.",
    "تم تنفيذ إعادة القياس.",
  ]) {
    const r = claimFilter(bad, { states });
    assert.ok(r.violations.length >= 1, bad);
    assert.doesNotMatch(r.text, /now admitted|been admitted|was executed|is verified|granted the permit|اتقبلت|تم تنفيذ/, bad);
  }
  const ok = claimFilter("HUMAN-0 admission is decided by the Genesis bridge, not by me.", { states });
  assert.equal(ok.violations.length, 0);
  const backed = claimFilter("You are admitted as HUMAN-0 [F6].", { states: { ...states, human0: "admitted" } });
  assert.equal(backed.violations.length, 0, "a claim backed by the authoritative state is allowed");
});

test("'no actions taken' is stated only from an action log", () => {
  assert.match(actionFooter([]), /no actions taken \(action log: 0 entries\)/);
  assert.match(actionFooter(null), /actions: unknown/);
  assert.match(actionFooter([{ kind: "action", what: "x" }]), /1 action/);
});

test("the prompt carries a grounded authority block and the no-effect-claims contract", () => {
  const brief = buildCompanionBrief({ human0: human0FromRealm(realmAdmitted, "GET http://127.0.0.1:4301/api/realm") }, { now: Date.parse("2026-12-05T20:54:00Z") });
  assert.ok(!brief.more_decisions.some(d => d.id === "human0") && brief.next_step?.id !== "human0", "no phantom HUMAN-0 decision when the realm says admitted");
  const block = authorityStateBlock({ human0: "admitted", rw: "unknown" });
  assert.match(block, /AUTHORITY STATE/);
  const p = companionSystemPrompt(brief);
  assert.match(p, /AUTHORITY STATE/);
  assert.match(p, /never say .*(admitted|executed|verified)/i);
});

// Mount-order robustness (independent reconcile, 01:24 GST): the bridge and other units started before
// /data was mounted. An empty realm (0 events) or an unmounted /data must read as UNKNOWN, never as
// "not admitted", so no phantom admit decision can appear again.
test("an empty realm or unmounted /data reads as unknown, never 'not admitted'", () => {
  const emptyReplay = { human: null, urp: { state: "INITIALIZING", events_applied: 0 } };
  assert.equal(human0FromRealm(emptyReplay, "r").admitted, null);
  assert.equal(human0FromRealm(emptyReplay, "r").state, "unknown");
  assert.equal(human0FromRealm(realmAdmitted, "r", { dataMounted: false }).state, "unknown");
  assert.equal(human0FromRealm(realmAdmitted, "r", { dataMounted: true }).state, "admitted");
  const brief = buildCompanionBrief({ human0: human0FromRealm(emptyReplay, "r") }, { now: Date.parse("2026-12-05T20:54:00Z") });
  assert.ok(![brief.next_step, ...brief.more_decisions].some(d => d?.id === "human0"), "no phantom admit decision");
  assert.ok(brief.unknowns.some(u => /HUMAN-0/.test(u.what)));
});
