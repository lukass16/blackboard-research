import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { networkPolicy, PACKAGE_HOSTS } from "./network.js";
import { openSandbox, openSandboxOrSkip, type Sandbox } from "./sandbox.js";

test("the default policy lets literature and package hosts through, and ask lets none", () => {
  const policy = networkPolicy({ allow: ["example.org"] });
  assert.equal(policy.mode, "allowlist");
  for (const host of ["arxiv.org", "api.openalex.org", "localhost:23119", ...PACKAGE_HOSTS, "example.org"]) {
    assert.ok(policy.allow.includes(host), host);
  }
  assert.deepEqual(networkPolicy({ mode: "ask" }).allow, []);
  assert.throws(() => networkPolicy({ mode: "open" as never }), /Unknown \[network\] mode/);
});

/** Run `argv` in the sandbox and collect its output. */
async function run(sandbox: Sandbox, script: string, cwd: string) {
  const { command, args, env } = await sandbox.wrap(["sh", "-c", script]);
  const child = spawn(command, args, { cwd, env: { ...process.env, ...env } });
  let output = "";
  child.stdout.on("data", (chunk) => {
    output += chunk;
  });
  child.stderr.on("data", (chunk) => {
    output += chunk;
  });
  const code = await new Promise((resolve) => child.on("close", resolve));
  return { code, output };
}

// The OS sandbox needs bubblewrap on Linux. A machine without it skips the tests that run one.
async function withSandbox(
  t: { skip: (reason: string) => void },
  asked: string[],
  body: (sandbox: Sandbox, dir: string) => Promise<void>,
  allow: string[] = [],
  answer = false,
) {
  const dir = await realpath(await mkdtemp(path.join(tmpdir(), "lilac-sandbox-")));
  let sandbox: Sandbox;
  try {
    sandbox = await openSandbox({
      root: dir,
      policy: { mode: "allowlist", allow },
      coreUrl: "ws://127.0.0.1:1",
      ask: async (host) => {
        asked.push(host);
        return answer;
      },
    });
  } catch (error) {
    t.skip(String(error));
    await rm(dir, { recursive: true });
    return;
  }
  try {
    await body(sandbox, dir);
  } finally {
    await sandbox.close();
    await rm(dir, { recursive: true });
  }
}

test("a command writes inside the project but not outside it", { timeout: 30_000 }, async (t) => {
  const outside = await realpath(await mkdtemp(path.join(process.env.HOME ?? "/", ".lilac-outside-")));
  try {
    await withSandbox(t, [], async (sandbox, dir) => {
      const inside = await run(sandbox, "echo kept > note.txt", dir);
      assert.equal(inside.code, 0, inside.output);
      assert.equal((await readFile(path.join(dir, "note.txt"), "utf8")).trim(), "kept");

      const blocked = await run(sandbox, `echo leaked > ${outside}/leak.txt`, dir);
      assert.notEqual(blocked.code, 0);
      await assert.rejects(readFile(path.join(outside, "leak.txt")));
    });
  } finally {
    await rm(outside, { recursive: true });
  }
});

// Claude Code writes its cwd to `/tmp/claude-*-cwd` after every command; a refusal fails them all.
test("a command writes to /tmp", { timeout: 30_000 }, async (t) => {
  const file = `/tmp/lilac-sandbox-${process.pid}-cwd`;
  try {
    await withSandbox(t, [], async (sandbox, dir) => {
      const result = await run(sandbox, `pwd -P >| ${file}`, dir);
      assert.equal(result.code, 0, result.output);
    });
  } finally {
    await rm(file, { force: true });
  }
});

test("a host outside the allowlist asks, and a refusal fails the request", { timeout: 30_000 }, async (t) => {
  const asked: string[] = [];
  await withSandbox(t, asked, async (sandbox, dir) => {
    const result = await run(sandbox, "curl -sS -m 10 -o /dev/null https://example.com", dir);
    assert.notEqual(result.code, 0);
    assert.deepEqual(asked, ["example.com"]);
  });
});

test("an allowed host passes without asking", { timeout: 30_000 }, async (t) => {
  // A local server stands in for a literature host, so the test needs no internet.
  const server = createServer((_request, response) => response.end("ok"));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as { port: number };
  const asked: string[] = [];
  try {
    await withSandbox(
      t,
      asked,
      async (sandbox, dir) => {
        const result = await run(
          sandbox,
          `env -u NO_PROXY -u no_proxy curl -sS -m 10 http://127.0.0.1:${port}/`,
          dir,
        );
        assert.equal(result.output, "ok", result.output);
        assert.deepEqual(asked, []);
      },
      [`127.0.0.1:${port}`],
    );
  } finally {
    server.close();
  }
});

test("a sandbox that cannot start is skipped with its reason, unless it is required", async () => {
  const broken = () => Promise.reject(new Error("no user namespaces"));
  assert.deepEqual(await openSandboxOrSkip(broken, false), { unsandboxed: "no user namespaces" });
  await assert.rejects(openSandboxOrSkip(broken, true), /no user namespaces/);
  const fake = { shellEnv: {} } as Sandbox;
  assert.deepEqual(await openSandboxOrSkip(() => Promise.resolve(fake), true), { sandbox: fake });
});
