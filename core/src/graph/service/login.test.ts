import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { nodeFetch } from "../../remote/net.js";
import { runServiceCommand } from "./commands.js";
import { type FakeGraphService, startFakeGraphService } from "./fake-service.test-helper.js";

// `lilac-graph login`: the agent prints a link, the person approves, `login --wait` saves the key, and every
// later command uses it with no environment variable.
let server: FakeGraphService;
let dir: string;
before(async () => {
  server = await startFakeGraphService();
  dir = await mkdtemp(path.join(tmpdir(), "lilac-login-"));
});
after(async () => {
  await server.close();
  await rm(dir, { recursive: true });
});

/** Run as an agent with no key in its environment; each wait lets `onWait` act as the person. */
const run = (argv: string[], onWait: () => void = () => {}) =>
  runServiceCommand(argv, {
    env: { LILAC_SERVER: server.origin, LILAC_CONFIG_DIR: dir },
    fetch: nodeFetch,
    prog: "lilac-graph",
    cwd: ".",
    sleep: async () => onWait(),
  });

test("no key: the error says to log in", async () => {
  const result = await run(["graphs"]);
  assert.equal(result.code, 1);
  assert.match(result.output, /Run `lilac-graph login`/);
});

test("login prints a link, --wait saves the key once approved, and later commands use it", async () => {
  assert.match((await run(["login", "--wait"])).output, /No login is waiting/);
  const started = await run(["login", "--name", "Claude Code", "--graph", "notes"]);
  assert.equal(started.code, 0);
  const code = /Code: (\S+)\./.exec(started.output)?.[1] ?? "";
  assert.match(started.output, /open this link.*\n {2}http:\/\/127\.0\.0\.1:\d+\/device\?code=BCDF-GH00\n/);
  assert.match(started.output, /Then run `lilac-graph login --wait`/);
  assert.deepEqual(
    [...server.logins.values()].map(({ name, graphs }) => [name, graphs]),
    [["Claude Code", ["notes"]]],
  );

  // Pending until the person approves, during the first wait.
  const waited = await run(["login", "--wait"], () => server.answerLogin(code, "approved"));
  assert.equal(waited.code, 0, waited.output);
  assert.match(waited.output, /^Logged in\. The key is saved in .*graph-token\.json/);
  assert.doesNotMatch(waited.output, /lilac_at_/);
  const file = path.join(dir, "graph-token.json");
  if (process.platform !== "win32") assert.equal((await stat(file)).mode & 0o777, 0o600);
  assert.match(JSON.parse(await readFile(file, "utf8"))[server.origin].token, /^lilac_at_login_/);

  // No env token, yet `new` and `graphs` work; the output never holds the key.
  assert.equal((await run(["new", "rl-notes", "--about", "RL"])).code, 0);
  const listed = await run(["graphs"]);
  assert.match(listed.output, /^rl-notes {2}0 rows {2}RL$/);
  assert.match((await run(["login", "--wait"])).output, /No login is waiting/);
});

test("a denied login says so and leaves no key behind", async () => {
  const other = await mkdtemp(path.join(tmpdir(), "lilac-login-"));
  const env = { LILAC_SERVER: server.origin, LILAC_CONFIG_DIR: other };
  const go = (argv: string[], onWait = () => {}) =>
    runServiceCommand(argv, {
      env,
      fetch: nodeFetch,
      prog: "lilac-graph",
      cwd: ".",
      sleep: async () => onWait(),
    });
  const code = /Code: (\S+)\./.exec((await go(["login"])).output)?.[1] ?? "";
  const denied = await go(["login", "--wait"], () => server.answerLogin(code, "denied"));
  assert.deepEqual([denied.code, /denied/.test(denied.output)], [1, true]);
  assert.match((await go(["graphs"])).output, /Run `lilac-graph login`/);
  await rm(other, { recursive: true });
});
