import assert from "node:assert/strict";

// Test driver for input review only. Never answers operation-specific consent.
export function driveReviewedChat({ stdin, stdout }, lines) {
  const pending = [...lines];
  let output = "";
  let awaitingReview = false;
  let finished = false;
  stdout.on("data", (chunk) => {
    if (finished) return;
    output += chunk.toString("utf8");
    if (!awaitingReview && output.endsWith("dema> ")) {
      output = "";
      if (!pending.length) {
        finished = true;
        stdin.end();
        return;
      }
      awaitingReview = true;
      const line = pending.shift();
      setImmediate(() => stdin.write(line + "\n"));
    } else if (awaitingReview && output.endsWith("review> ")) {
      const token = /Actions:.*submit ([0-9a-f]{32})/.exec(output)?.[1];
      assert.ok(token, "fixture must answer the current input-review challenge");
      output = "";
      awaitingReview = false;
      setImmediate(() => stdin.write(`submit ${token}\n`));
    }
  });
}
