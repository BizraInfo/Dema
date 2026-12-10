import assert from "node:assert/strict";
import test from "node:test";
import { stepWorkspace } from "../apps/cli/src/terminal-workspace.js";

const home = { view: "home", active: null, scroll: 0 };
const line = (state, text, pasted = false) => stepWorkspace(state, { type: "line", line: text, pasted });
const key = (state, key) => stepWorkspace(state, { type: "key", key, maxScroll: 10 });

test("folder text only selects a preview and pasted input cannot dispatch or authorize", () => {
  assert.equal(line(home, "1", true).view, "home");
  const folder = line(home, "Count a folder");
  assert.equal(line(folder, "/tmp/folder\n--out /tmp/elsewhere", true).view, "folder");
  const review = line(folder, "/tmp/Folder with spaces", true);
  assert.equal(review.view, "review");
  assert.equal(line(review, "", true).active, null);
  assert.equal(key(review, "\t").view, "review");
  assert.equal(line(review, "").active.path, "/tmp/Folder with spaces");
});

test("return and navigation keep the last result and ignore canceled work", () => {
  const run = line(line(line(home, "1"), "/tmp/folder"), "");
  const result = Object.freeze({ totals: { files: 2 } });
  const done = stepWorkspace(run, { type: "outcome", job: run.active, result });
  const canceled = stepWorkspace(line(done, "doctor"), { type: "cancel" });
  assert.equal(stepWorkspace(canceled, { type: "outcome", job: run.active, result }), canceled);
  assert.equal(canceled.view, "home");
  const navigation = key(key(canceled, "\t"), "\x1b[B");
  assert.equal(line(navigation, "").result, result);
});
