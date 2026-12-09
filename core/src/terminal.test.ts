import assert from "node:assert/strict";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import WebSocket from "ws";
import { type Handlers, startServer } from "./server.js";
import { openTerminals, stripCommandMark, terminalShellEnv } from "./terminal.js";

/** A real server with only the terminal methods, and a client that records what the core pushes. */
async function serve(root: string) {
  const output: Record<string, string> = {};
  const exits: string[] = [];
  const terminals = openTerminals(
    root,
    { SHELL: "/bin/sh" },
    (id, data) => {
      output[id] = (output[id] ?? "") + data;
    },
    (id) => exits.push(id),
  );
  const handlers: Partial<Handlers> = {
    "terminal/open": (params) => terminals.open(params),
    "terminal/write": ({ id, data }) => {
      terminals.write(id, data);
      return null;
    },
    "terminal/close": async ({ id }) => {
      await terminals.close(id);
      return null;
    },
  };
  const server = startServer(handlers as Handlers, 0);
  const url = await server.listening;
  return { url, server, terminals, output, exits };
}

/** Poll until `done` holds, or fail: shell output arrives whenever the pty gets to it. */
async function until(done: () => boolean) {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (done()) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("timed out");
}

test("a terminal opens in the project root, echoes a command, and closes its process group", {
  timeout: 20_000,
}, async () => {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), "lilac-terminal-")));
  const { url, server, output, exits } = await serve(root);
  const socket = new WebSocket(url);
  await new Promise((resolve) => socket.once("open", resolve));

  // Minimal JSON-RPC client: one request, resolve with its result.
  let nextId = 0;
  const call = (method: string, params: object) =>
    new Promise<{ result: Record<string, string> }>((resolve) => {
      const id = ++nextId;
      const onMessage = (data: WebSocket.RawData) => {
        const message = JSON.parse(data.toString());
        if (message.id !== id) return;
        socket.off("message", onMessage);
        resolve(message);
      };
      socket.on("message", onMessage);
      socket.send(JSON.stringify({ jsonrpc: "2.0", id, method, params }));
    });

  try {
    const { id } = (await call("terminal/open", { cols: 80, rows: 24 })).result;
    // The shell starts in the project root, and arithmetic proves it ran the line rather than echoed it.
    await call("terminal/write", {
      id,
      data: "pwd; echo sum=$((20+22)); sh -c 'echo child=$$; exec sleep 300'\n",
    });
    await until(() => /child=\d+/.test(output[id] ?? ""));
    assert.match(output[id], new RegExp(root.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
    assert.match(output[id], /sum=42/);
    const child = Number(/child=(\d+)/.exec(output[id])?.[1]);

    await call("terminal/close", { id });
    assert.deepEqual(exits, [id]);
    // A job running in the shell hung up with it.
    await until(() => {
      try {
        process.kill(child, 0);
        return false;
      } catch {
        return true;
      }
    });
  } finally {
    socket.close();
    await server.close();
    await rm(root, { recursive: true });
  }
});

test("terminal shell env enables color tools without touching dotfiles", () => {
  const env = terminalShellEnv({ HOME: "/tmp/home", SHELL: "/bin/sh" });
  assert.equal(env.TERM, "xterm-256color");
  assert.equal(env.COLORTERM, "truecolor");
  assert.equal(env.CLICOLOR, "1");
  assert.equal(env.GIT_CONFIG_VALUE_0, "auto");
  assert.ok(env.LS_COLORS?.includes("di="));
  assert.ok(env.GREP_COLORS?.includes("mt="));
});

test("a completion mark is removed from the terminal stream, including a split chunk", () => {
  const mark = "\u001b]lilac-login-abc\u0007";
  const whole = stripCommandMark("", `open this url${mark}done`, mark);
  assert.equal(whole.done, true);
  assert.equal(whole.visible, "open this urldone");
  assert.equal(whole.visible.includes(mark), false);

  const splitAt = mark.length - 4;
  const head = stripCommandMark("", `open this url${mark.slice(0, splitAt)}`, mark);
  assert.equal(head.done, false);
  assert.equal(head.visible, "open this url");
  const tail = stripCommandMark(head.carry, `${mark.slice(splitAt)}done`, mark);
  assert.equal(tail.done, true);
  assert.equal(tail.visible, "done");
  assert.equal(`${head.visible}${tail.visible}`.includes("lilac-login"), false);
});

test("run reports when the shell command exits and hides the completion mark", {
  timeout: 20_000,
}, async () => {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), "lilac-terminal-login-")));
  const output: Record<string, string> = {};
  let finished = 0;
  const terminals = openTerminals(
    root,
    { SHELL: "/bin/sh" },
    (id, data) => {
      output[id] = (output[id] ?? "") + data;
    },
    () => {},
  );
  const mark = "\u001b]lilac-login-abc\u0007";
  try {
    const { id } = await terminals.run(
      "/bin/sh -c 'printf url=https://example.test; printf \"\\033]lilac-login-abc\\007\"'\n",
      mark,
      () => {
        finished += 1;
      },
    );
    await until(() => finished === 1);
    assert.match(output[id] ?? "", /url=https:\/\/example\.test/);
    assert.equal((output[id] ?? "").includes(mark), false);
    assert.equal(finished, 1);
  } finally {
    terminals.closeAll();
    await rm(root, { recursive: true });
  }
});

test("a page from another origin cannot open a connection to the core", async () => {
  const { url, server } = await serve(await realpath(tmpdir()));
  try {
    const rejected = new WebSocket(url, { origin: "https://evil.example" });
    await new Promise((resolve) => rejected.once("error", resolve));
    const local = new WebSocket(url, { origin: "http://localhost:5173" });
    await new Promise((resolve, reject) => {
      local.once("open", resolve);
      local.once("error", reject);
    });
    local.close();
  } finally {
    await server.close();
  }
});
