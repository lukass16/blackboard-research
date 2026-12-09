import assert from "node:assert/strict";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { teamProject } from "./roster/fake-team.test-helper.js";
import { readSnapshot, snapshotHash } from "./roster/snapshot.js";
import { finishPendingApply, readProjectRoster } from "./roster/state.js";
import { createProject } from "./scaffold.js";

test("a project made from a roster opens with that team, not edited, and keeps the starter config", async () => {
  const source = await teamProject();
  const snapshot = await readSnapshot(source.root, source.appDir);
  const parent = await mkdtemp(path.join(tmpdir(), "lilac-scaffold-"));

  const dir = await createProject(parent, "Fiber traps", {
    name: "theory-team",
    version: 2,
    snapshot,
    updatedAt: "",
  });
  // The launcher only leaves a marker; the team is applied by the core on open.
  assert.match(await readFile(path.join(dir, "lilac.toml"), "utf8"), /\[agents\.opencode\]/);
  assert.doesNotMatch(await readFile(path.join(dir, "lilac.toml"), "utf8"), /\[\[agent\]\]/);
  assert.equal((await readProjectRoster(dir)).from?.name, "theory-team");

  await finishPendingApply(dir, { appDir: source.appDir, now: () => 1 });
  const state = await readProjectRoster(dir);
  assert.equal(state.apply, undefined);
  assert.deepEqual(state.from, { name: "theory-team", version: 2, sha: snapshotHash(snapshot) });
  assert.equal(state.history.at(-1)?.note, "Picked theory-team v2");
  assert.deepEqual((await readSnapshot(dir, source.appDir)).agents, snapshot.agents);
  assert.match(await readFile(path.join(dir, "lilac.toml"), "utf8"), /\[agents\.opencode\]/);
});

test("a project made without a roster has no roster file", async () => {
  const parent = await mkdtemp(path.join(tmpdir(), "lilac-scaffold-"));
  const dir = await createProject(parent, "Plain");
  assert.deepEqual(await readProjectRoster(dir), { history: [] });
});
