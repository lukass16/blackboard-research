import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { followSyncProject } from "./sync.js";
import { runSyncCommand } from "./sync-command.js";

test("lilac sync status and off read and clear the folder's sync file, with no account needed", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "lilac-sync-cli-"));
  try {
    assert.match(await runSyncCommand("status", root), /is off/);
    await followSyncProject(root, "http://fake", "proj_9");
    assert.match(await runSyncCommand("status", root), /is on \(project proj_9/);
    assert.match(await runSyncCommand("off", root), /is off/);
    assert.match(await runSyncCommand("status", root), /is off/);
    await assert.rejects(runSyncCommand("flip", root), /usage: lilac sync/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
