import assert from "node:assert/strict";
import { test } from "node:test";
import { connectCore } from "../rpc-client.js";
import { exitReason, openProjectCores } from "./cores.js";
import { fakeCoreSpawn } from "./fake-core.test-helper.js";

test("each project gets its own core on its own port, reused on a second open", async () => {
  const cores = openProjectCores({ spawn: fakeCoreSpawn, startTimeoutMs: 20_000 });
  try {
    const [a, b] = await Promise.all([cores.open("/tmp/project-a"), cores.open("/tmp/project-b")]);
    assert.notEqual(a, b);
    assert.match(a, /^ws:\/\/127\.0\.0\.1:\d+$/);
    assert.equal(await cores.open("/tmp/project-a"), a);
    const client = await connectCore(b);
    assert.equal((await client.call("health")).project, "/tmp/project-b");
    client.close();
    assert.deepEqual(
      cores
        .list()
        .map((entry) => entry.project)
        .sort(),
      ["/tmp/project-a", "/tmp/project-b"],
    );
    await cores.close("/tmp/project-a");
    assert.deepEqual(
      cores.list().map((entry) => entry.project),
      ["/tmp/project-b"],
    );
  } finally {
    await cores.closeAll();
  }
});

test("a core that dies at startup fails the open at once, with its own error", async () => {
  const cores = openProjectCores({ spawn: fakeCoreSpawn, startTimeoutMs: 60_000 });
  const started = Date.now();
  try {
    await assert.rejects(cores.open("/tmp/broken"), /^Error: uv is not installed, so lilac cannot start$/);
    assert.ok(Date.now() - started < 20_000);
    assert.deepEqual(cores.list(), []);
  } finally {
    await cores.closeAll();
  }
});

test("exitReason picks the thrown error line, else the last line printed", () => {
  const stack =
    "file:///x.js:68\n  throw new Error(UV_MISSING);\n\nError: uv is missing.\n    at f (x.js:1)\n\nNode.js v22";
  assert.equal(exitReason(1, stack), "uv is missing.");
  assert.equal(exitReason(1, "bad config\n"), "bad config");
  assert.equal(exitReason(null, ""), "it exited with code null");
});
