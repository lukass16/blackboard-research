import assert from "node:assert/strict";
import { appendFileSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { Trace } from "./trace.js";

const traceFile = () => path.join(mkdtempSync(path.join(tmpdir(), "lilac-trace-")), "traces", "core.jsonl");

test("a trace on disk survives a restart and keeps counting", () => {
  const file = traceFile();
  const first = new Trace(file);
  first.record({ agent: "a", kind: "prompt", text: "hi" });
  first.record({ agent: "a", kind: "stop", stopReason: "end_turn" });

  const second = new Trace(file);
  assert.deepEqual(
    second.events.map((event) => [event.seq, event.kind]),
    [
      [0, "prompt"],
      [1, "stop"],
    ],
  );
  second.record({ agent: "b", kind: "prompt", text: "next" });
  assert.equal(new Trace(file).events.at(-1)?.seq, 2);
});

test("a torn last line is skipped and a rename is kept", () => {
  const file = traceFile();
  const trace = new Trace(file);
  trace.record({ agent: "old", kind: "prompt", text: "hi" });
  appendFileSync(file, '{"agent":"x","ki');
  assert.equal(new Trace(file).events.length, 1);

  trace.renameAgent("old", "new");
  assert.equal(new Trace(file).events[0]?.agent, "new");
});

test("secrets never reach the file", () => {
  const file = traceFile();
  const trace = new Trace(file);
  trace.addSecret("s3cret-value");
  trace.record({ agent: "a", kind: "error", message: "boom s3cret-value" });
  assert.ok(!JSON.stringify(new Trace(file).events).includes("s3cret-value"));
});

test("the file stays under the cap and keeps one older segment", () => {
  const file = traceFile();
  const trace = new Trace(file, 180);
  for (let index = 0; index < 12; index++)
    trace.record({ agent: "a", kind: "prompt", text: `turn ${index}` });
  const live = readFileSync(file, "utf8");
  const older = readFileSync(`${file}.1`, "utf8");
  assert.ok(Buffer.byteLength(live) <= 180);
  assert.ok(older.length > 0);
  const reloaded = new Trace(file, 180);
  assert.ok(reloaded.events.length < 12);
  assert.equal(reloaded.events.at(-1)?.seq, 11);
  assert.equal(JSON.stringify(reloaded.events).includes("turn 11"), true);
});
