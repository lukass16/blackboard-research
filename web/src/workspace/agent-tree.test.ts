import assert from "node:assert/strict";
import { test } from "node:test";
import type { AgentNode } from "@lilac/core/protocol";
import { runDuration } from "./agent-tree.js";

test("duration is the run length", () => {
  const node = {
    startedAt: 1_000,
    endedAt: 65_400,
  } as AgentNode;
  assert.equal(runDuration(node), "1m 4s");
  assert.equal(runDuration({ ...node, endedAt: undefined }), undefined);
});
