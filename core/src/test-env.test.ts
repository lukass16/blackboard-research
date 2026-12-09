import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";

test("local-graph tests stay green when the shell exports the service variables", () => {
  const run = spawnSync(
    process.execPath,
    ["--import", "tsx", "--import", "./src/test-env.ts", "--test", "src/graph/files.test.ts"],
    {
      encoding: "utf8",
      env: {
        ...process.env,
        LILAC_SERVER: "http://localhost:1",
        LILAC_GRAPH: "x",
        LILAC_API_TOKEN: "lilac_at_x",
      },
    },
  );
  assert.equal(run.status, 0, run.stdout.slice(-800));
});
