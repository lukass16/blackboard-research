import assert from "node:assert/strict";
import { test } from "node:test";
import { parseChannelFlags } from "./headless-args.js";

test("parseChannelFlags defaults permissions to deny and leaves timeout unset", () => {
  const argv = ["run", "hello"];
  assert.deepEqual(parseChannelFlags(argv), { permissions: "deny", timeoutSec: undefined, attach: [] });
  assert.deepEqual(argv, ["run", "hello"]);
});

test("parseChannelFlags reads --permissions and --timeout", () => {
  const argv = ["chat", "--permissions", "allow", "--timeout", "90"];
  assert.deepEqual(parseChannelFlags(argv), { permissions: "allow", timeoutSec: 90, attach: [] });
  assert.deepEqual(argv, ["chat"]);
});

test("parseChannelFlags accepts the shared permission modes", () => {
  const argv = ["run", "--permissions", "accept-edits"];
  assert.deepEqual(parseChannelFlags(argv), {
    permissions: "accept-edits",
    timeoutSec: undefined,
    attach: [],
  });
  assert.deepEqual(argv, ["run"]);
});

test("parseChannelFlags rejects a bad --timeout", () => {
  assert.throws(() => parseChannelFlags(["run", "--timeout", "nope"]), /--timeout/);
});

test("parseChannelFlags collects repeated --attach paths and leaves the task", () => {
  const argv = ["run", "--attach", "a.pdf", "look", "--attach", "b.png"];
  assert.deepEqual(parseChannelFlags(argv), {
    permissions: "deny",
    timeoutSec: undefined,
    attach: ["a.pdf", "b.png"],
  });
  assert.deepEqual(argv, ["run", "look"]);
});
