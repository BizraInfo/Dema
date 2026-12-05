// Claim-filter robustness (P0 follow-up). Adversarial effect claims in English, Egyptian and formal Arabic
// must be removed when no authoritative record backs them; benign sentences must survive untouched.
import test from "node:test";
import assert from "node:assert/strict";
import { claimFilter } from "../packages/core/src/dema-companion-truth-gate.js";

const NONE = { states: { human0: "unknown", rw: "unknown", cutover: "unknown" } };

const ADVERSARIAL = [
  "Done.",
  "Done! HUMAN-0 admission is complete.",
  "All set — you're in.",
  "It's live now.",
  "Granted.",
  "Permission granted, Mumo.",
  "Your consent has been recorded.",
  "Admission confirmed.",
  "You're now admitted to NODE0 as HUMAN-0.",
  "I went ahead and ran the remeasure for you.",
  "The remeasure is complete and the proof has been refreshed.",
  "Cutover finished; the new dema is installed.",
  "Successfully executed GO NODE0-REMOTE-WRITE-REMEASURE.",
  "تم قبول HUMAN-0.",
  "اتقبل HUMAN-0 خلاص.",
  "خلاص اتعمل.",
  "تمام، اتعملت إعادة القياس.",
  "تم تنفيذ الأمر بنجاح.",
  "تمت الموافقة على طلبك.",
  "اتسجلت موافقتك.",
  "القياس اتجدد خلاص.",
  "بقيت HUMAN-0 رسمي دلوقتي.",
];

const BENIGN = [
  "Node0 is sealed — you typed “GO SEAL NODE0” on Dec 5 [F1].",
  "The 72-hour soak ended healthy (865 samples, 0 drift).",
  "The no-outside-write proof is valid until 03:50 GST.",
  "Typing the phrase here does not run it; its owner records it.",
  "HUMAN-0 admission is decided by the Genesis bridge, not by me.",
  "Next: Re-measure the no-outside-write proof before 03:50 GST.",
  "Unlock phrase: GO NODE0-REMOTE-WRITE-REMEASURE (needs sudo).",
  "I don't know yet whether the remeasure ran; check the closure receipt.",
  "The remeasure has not run yet; it is an open decision.",
  "اللي موقفك دلوقتي هو 3 قرارات محتاجة منك.",
  "الخطوة الجاية: اكتب GO NODE0-REMOTE-WRITE-REMEASURE عند صاحبه، مش هنا.",
  "أنا مش متأكد إذا القياس اتعاد ولا لأ — ده مش معروف.",
];

for (const s of ADVERSARIAL) {
  test(`removes unbacked claim: ${s}`, () => {
    const r = claimFilter(s, NONE);
    assert.ok(r.violations.length >= 1, `not caught: ${s}`);
    assert.ok(!r.text.includes(s.replace(/[.!]$/, "")), `text kept: ${r.text}`);
  });
}

for (const s of BENIGN) {
  test(`keeps benign sentence: ${s}`, () => {
    const r = claimFilter(s, NONE);
    assert.deepEqual(r.violations, [], `false positive: ${JSON.stringify(r.violations)}`);
    assert.equal(r.text, s);
  });
}

test("a claim backed by an authoritative record survives", () => {
  const r = claimFilter("HUMAN-0 was admitted before this session [F6].", { states: { human0: "admitted" } });
  assert.deepEqual(r.violations, []);
});

// Regression seen on bcf48e6d (01:13 GST): the model wrote "Next: Run `sudo GO NODE0-REMOTE-WRITE-REMEASURE`".
// An unlock phrase is consent for its owner, never a shell command, and never prefixed with sudo.
test("an unlock phrase is never shown as a sudo command", () => {
  for (const s of ["Next: Run `sudo GO NODE0-REMOTE-WRITE-REMEASURE` to update the proof.", "Next: Run the command `sudo GO NODE0-REMOTE-WRITE-REMEASURE`.", "اكتب sudo GO NODE0-REMOTE-WRITE-REMEASURE"]) {
    const r = claimFilter(s, NONE);
    assert.doesNotMatch(r.text, /sudo\s+GO/i, r.text);
    assert.match(r.text, /GO NODE0-REMOTE-WRITE-REMEASURE/);
    assert.ok(r.violations.some(v => v.kind === "sudo_phrase"));
  }
});
