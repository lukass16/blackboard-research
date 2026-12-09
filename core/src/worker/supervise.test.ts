import assert from "node:assert/strict";
import { test } from "node:test";
import { superviseCore } from "./supervise.js";

test("a core that exits is started again, and abort stops the loop", async () => {
  const control = new AbortController();
  const lines: string[] = [];
  // Each "core" exits at once; after three exits the test stops the worker.
  const done = superviseCore({
    command: process.execPath,
    args: ["-e", "0"],
    signal: control.signal,
    restartDelayMs: 1,
    maxDelayMs: 2,
    log: (line) => {
      lines.push(line);
      if (lines.length === 3) control.abort();
    },
  });
  await done;
  assert.equal(lines.length, 3);
  assert.match(lines[0] ?? "", /core exited \(0\)/);
});

test("abort kills a running core", async () => {
  const control = new AbortController();
  const done = superviseCore({
    command: process.execPath,
    args: ["-e", "setInterval(() => {}, 1000)"],
    signal: control.signal,
  });
  setTimeout(() => control.abort(), 100);
  await done;
});
