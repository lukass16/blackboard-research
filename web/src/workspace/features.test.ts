import assert from "node:assert/strict";
import { test } from "node:test";
import { orderAgents, visibleAgents } from "./features";

test("the picker hides echo unless Experimental is on, and keeps configured agents", () => {
  assert.deepEqual(visibleAgents(["opencode", "echo"], false), ["opencode"]);
  assert.deepEqual(visibleAgents(["opencode", "echo"], true), ["opencode", "echo"]);
  assert.deepEqual(visibleAgents(["echo"], false), []);
});

test("opencode is the default agent, then Claude, then the other configured names", () => {
  assert.deepEqual(orderAgents(visibleAgents(["claude", "echo", "helper", "opencode"], false)), [
    "opencode",
    "claude",
    "helper",
  ]);
  assert.deepEqual(orderAgents(["claude"]), ["claude"]);
  assert.deepEqual(orderAgents(["lead", "helper"]), ["lead", "helper"]);
});
