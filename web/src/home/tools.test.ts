import assert from "node:assert/strict";
import { test } from "node:test";
import type { ToolReport } from "./bridge";
import { toolReady, toolStatus } from "./Tools.js";

const base: ToolReport = {
  id: "claude",
  label: "Claude Code",
  installed: false,
  loggedIn: null,
  login: "claude",
};

test("tool status stays optional: missing, installed, or logged in", () => {
  assert.equal(toolStatus(base), "Not installed");
  assert.equal(toolStatus({ ...base, installed: true, loggedIn: false }), "Not logged in");
  assert.equal(toolStatus({ ...base, installed: true, loggedIn: true }), "Logged in");
  assert.equal(
    toolStatus({ ...base, id: "opencode", label: "OpenCode", installed: true, login: undefined }),
    "Installed",
  );
});

test("tool ready matches install and plan login", () => {
  assert.equal(toolReady(base), false);
  assert.equal(toolReady({ ...base, installed: true, loggedIn: false }), false);
  assert.equal(toolReady({ ...base, installed: true, loggedIn: true }), true);
  assert.equal(
    toolReady({
      ...base,
      id: "opencode",
      label: "OpenCode",
      installed: true,
      login: undefined,
      loggedIn: null,
    }),
    true,
  );
});
