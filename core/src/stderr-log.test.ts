import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { redact } from "./models/redact.js";
import { captureStderr } from "./stderr-log.js";

test("stderr is copied, scrubbed, and rotated", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "lilac-stderr-"));
  const file = path.join(dir, "core.stderr.log");
  const stop = captureStderr(file, redact, 80);
  try {
    console.error("started ANTHROPIC_API_KEY=sk-ant-abcdefghijklmnop");
    console.error("x".repeat(200));
  } finally {
    stop();
  }
  const names = readdirSync(dir).sort();
  assert.ok(names.includes("core.stderr.log"));
  assert.ok(names.includes("core.stderr.log.1"));
  const text = names.map((name) => readFileSync(path.join(dir, name), "utf8")).join("");
  assert.match(text, /started/);
  assert.equal(text.includes("sk-ant-abcdefghijklmnop"), false);
  assert.match(text, /ANTHROPIC_API_KEY=\[redacted\]/);
});
