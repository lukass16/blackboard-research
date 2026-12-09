import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { Run } from "./protocol.js";
import { openRuns, renderTerminal } from "./runs.js";
import { openSandbox } from "./sandbox/sandbox.js";

async function project() {
  return realpath(await mkdtemp(path.join(tmpdir(), "lilac-runs-")));
}

/** Poll until the run reaches a state the test is waiting for. */
async function until(runs: ReturnType<typeof openRuns>, id: string, done: (run: Run) => boolean) {
  for (let attempt = 0; attempt < 100; attempt++) {
    const run = (await runs.list()).find((item) => item.id === id);
    if (run && done(run)) return run;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("run never reached the expected state");
}

test("a run finishes with its log and exit code, and a new core still sees it", {
  timeout: 20_000,
}, async () => {
  const dir = await project();
  const first = openRuns(dir, {}, () => {});
  try {
    const started = await first.start({ command: "echo step 1; echo step 2; exit 3", name: "demo" });
    assert.equal(started.host, "local");
    const run = await until(first, started.id, (item) => item.state !== "running");
    assert.deepEqual([run.state, run.exitCode, run.lastLine], ["failed", 3, "step 2"]);
    assert.deepEqual(await first.log(run.id), { text: "step 1\nstep 2\n", truncated: false });

    // A reopened window talks to a core that rebuilds the list from `.lilac/runs/`.
    const second = openRuns(dir, {}, () => {});
    assert.deepEqual(await second.list(), [run]);
    second.close();
  } finally {
    first.close();
    await rm(dir, { recursive: true });
  }
});

test("a run keeps going without the core, and stop kills the whole process group", {
  timeout: 20_000,
}, async () => {
  const dir = await project();
  const runs = openRuns(dir, {}, () => {});
  try {
    // The script spawns a child of its own, as a training script with workers would.
    const started = await runs.start({ command: "sleep 60 & echo alive; wait" });
    const running = await until(runs, started.id, (item) => item.lastLine === "alive");
    assert.equal(running.state, "running");
    // Nothing in the core owns the process: it is detached into its own group.
    assert.notEqual(running.pid, process.pid);
    runs.close();

    const reopened = openRuns(dir, {}, () => {});
    assert.equal((await reopened.list())[0]?.state, "running");
    const stopped = await reopened.stop(started.id);
    assert.equal(stopped.state, "stopped");
    assert.throws(() => process.kill(-(running.pid as number), 0), /ESRCH/);
    reopened.close();
  } finally {
    runs.close();
    await rm(dir, { recursive: true });
  }
});

test("a run with a pid that is gone and no exit code reads as lost", async () => {
  const dir = await project();
  const runs = openRuns(dir, {}, () => {});
  try {
    const folder = path.join(dir, ".lilac", "runs", "gone");
    await mkdir(folder, { recursive: true });
    await writeFile(
      path.join(folder, "run.json"),
      JSON.stringify({
        id: "gone",
        name: "gone",
        command: "x",
        host: "local",
        pid: 2 ** 22 + 1,
        startedAt: 1,
        cwd: ".",
      }),
    );
    assert.equal((await runs.list())[0]?.state, "lost");
  } finally {
    runs.close();
    await rm(dir, { recursive: true });
  }
});

test("runs use the project environment and refuse a folder outside the project", async () => {
  const dir = await project();
  const runs = openRuns(dir, { LILAC_TEST_VALUE: "from-env" }, () => {});
  try {
    const started = await runs.start({ command: "echo $LILAC_TEST_VALUE" });
    await until(runs, started.id, (item) => item.state === "finished");
    assert.equal((await runs.log(started.id)).text, "from-env\n");
    await assert.rejects(runs.start({ command: "pwd", cwd: ".." }), /Outside the project/);
    await assert.rejects(runs.start({ command: "pwd", cwd: tmpdir() }), /Outside the project/);
  } finally {
    runs.close();
    await rm(dir, { recursive: true });
  }
});

test("output renders like a terminal: carriage returns keep the latest, ANSI codes go", () => {
  const bars = "  0%|          | 0/3\r 33%|###       | 1/3\r100%|##########| 3/3\n";
  assert.equal(
    renderTerminal(`start\n${bars}\x1b[32mdone\x1b[0m\r\n`),
    "start\n100%|##########| 3/3\ndone\n",
  );
});

test("the log opens on the last lines, and full returns all of them", async () => {
  const dir = await project();
  const runs = openRuns(dir, {}, () => {});
  try {
    const started = await runs.start({ command: "seq 1 400" });
    await until(runs, started.id, (item) => item.state === "finished");
    const tail = await runs.log(started.id);
    assert.equal(tail.truncated, true);
    assert.equal(tail.text.split("\n")[0], "102");
    const full = await runs.log(started.id, true);
    assert.deepEqual([full.truncated, full.text.split("\n")[0]], [false, "1"]);
  } finally {
    runs.close();
    await rm(dir, { recursive: true });
  }
});

test("a sandboxed run writes in the project but is refused outside it", { timeout: 30_000 }, async (t) => {
  const dir = await project();
  // A sibling of the project: outside it, but not in temp (which scripts may use).
  const outside = await realpath(await mkdtemp(path.join(process.env.HOME ?? "/", ".lilac-outside-")));
  const sandbox = await openSandbox({
    root: dir,
    policy: { mode: "allowlist", allow: [] },
    coreUrl: "ws://127.0.0.1:1",
    ask: async () => false,
  }).catch((error) => {
    t.skip(String(error));
  });
  const runs = openRuns(dir, {}, () => {}, sandbox ?? undefined);
  try {
    if (!sandbox) return;
    const started = await runs.start({
      command: `echo kept > kept.txt; echo leaked > ${outside}/leak.txt; echo "exit=$?"`,
    });
    const run = await until(runs, started.id, (item) => item.state !== "running");
    assert.notEqual(run.lastLine, "exit=0");
    assert.equal((await readFile(path.join(dir, "kept.txt"), "utf8")).trim(), "kept");
    await assert.rejects(readFile(path.join(outside, "leak.txt")));
  } finally {
    runs.close();
    await sandbox?.close();
    await rm(dir, { recursive: true });
    await rm(outside, { recursive: true });
  }
});
