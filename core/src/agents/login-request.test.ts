import assert from "node:assert/strict";
import { test } from "node:test";
import { callLoginTool, type ElicitRequest, readElicitCaps } from "./login-mcp.js";
import {
  ghSignedIn,
  LOGIN_ARGV,
  type LoginRun,
  type LoginSpawn,
  openLoginSessions,
  publicLoginError,
  readLoginPrompt,
} from "./login-request.js";

const SECRET = "gho_example";

function tick() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/** A login CLI whose output the test pushes after the session is listening. */
function scripted() {
  let push: (chunk: string) => void = () => {};
  let finish: (code: number) => void = () => {};
  const writes: string[] = [];
  const spawn: LoginSpawn = () => {
    const run: LoginRun = {
      write: (data) => writes.push(data),
      kill: () => finish(1),
      onData: (cb) => {
        push = cb;
      },
      onExit: (cb) => {
        finish = cb;
      },
    };
    return run;
  };
  return {
    spawn,
    writes,
    send: (text: string) => push(text),
    exit: (code: number) => finish(code),
  };
}

test("a login prompt keeps the page and the one-time code, and drops a token", () => {
  const found = readLoginPrompt(
    `! First copy your one-time code: abcd-efgh\nhttps://github.com/login/device\nToken: ${SECRET}\n`,
  );
  assert.deepEqual(found, { url: "https://github.com/login/device", code: "ABCD-EFGH" });
  assert.equal(JSON.stringify(found).includes(SECRET), false);
  assert.equal(ghSignedIn({ code: 0, stdout: `Logged in to github.com\nToken: ${SECRET}` }), true);
  assert.equal(ghSignedIn({ code: 1, stdout: "Logged in to github.com" }), false);
});

test("the login commands are the official CLIs and do not take a token", () => {
  assert.deepEqual(LOGIN_ARGV.gh[0], "gh");
  assert.equal(LOGIN_ARGV.gh.includes("--with-token"), false);
  assert.deepEqual(LOGIN_ARGV.codex.slice(0, 3), ["codex", "login", "--device-auth"]);
  assert.deepEqual(LOGIN_ARGV.claude, ["claude", "auth", "login"]);
});

test("a secret or a URL in an error is replaced", () => {
  assert.equal(publicLoginError(new Error(`refused ${SECRET}`)).message, "Login failed.");
  assert.equal(
    publicLoginError(new Error("see https://github.com/login/device?x=1")).message,
    "Login failed.",
  );
  assert.equal(
    publicLoginError(new Error("The person declined the login.")).message,
    "The person declined the login.",
  );
});

test("begin returns the page and the code, and wait reports status without the output", async () => {
  const cli = scripted();
  let probed = false;
  const sessions = openLoginSessions(cli.spawn, async () => {
    probed = true;
    return true;
  });
  const pending = sessions.begin("gh");
  await tick();
  cli.send(
    `one-time code: ABCD-EFGH\nhttps://github.com/login/device\nToken: ${SECRET}\nPress Enter to open`,
  );
  const started = await pending;
  assert.equal(started.state, "prompt");
  if (started.state !== "prompt") return;
  assert.equal(started.url, "https://github.com/login/device");
  assert.equal(started.code, "ABCD-EFGH");
  assert.equal(JSON.stringify(started).includes(SECRET), false);
  assert.deepEqual(cli.writes, ["\r"]);
  const waiting = sessions.wait(started.id);
  cli.exit(0);
  assert.deepEqual(await waiting, { ok: true });
  assert.equal(probed, true);
});

test("output that ends before a page is a fixed error, even when it holds a token", async () => {
  const cli = scripted();
  const sessions = openLoginSessions(cli.spawn, async () => false, { promptMs: 500 });
  const pending = sessions.begin("claude");
  await tick();
  cli.send(`token ${SECRET}`);
  cli.exit(1);
  await assert.rejects(pending, (error: Error) => {
    assert.equal(error.message, "Claude login ended before it showed a page.");
    assert.equal(error.message.includes(SECRET), false);
    return true;
  });
});

test("a CLI that is already signed in skips the page", async () => {
  const cli = scripted();
  const sessions = openLoginSessions(cli.spawn, async () => true);
  const pending = sessions.begin("codex");
  await tick();
  cli.exit(0);
  assert.deepEqual(await pending, { state: "signed-in" });
});

test("a second login for the same service is refused while one is open", async () => {
  const cli = scripted();
  const sessions = openLoginSessions(cli.spawn, async () => true);
  const pending = sessions.begin("gh");
  await tick();
  cli.send("https://github.com/login/device\n");
  await pending;
  await assert.rejects(sessions.begin("gh"), /already open/);
  sessions.closeAll();
});

test("request_login asks for the browser, then reports success without the code", async () => {
  const seen: ElicitRequest[] = [];
  const methods: string[] = [];
  const text = await callLoginTool(
    "request_login",
    { service: "gh" },
    async (method, params) => {
      methods.push(method);
      if (method === "logins/begin") {
        return { state: "prompt", id: "login-1", url: "https://github.com/login/device", code: "ABCD-EFGH" };
      }
      if (method === "logins/wait") return { ok: true };
      throw new Error(`unexpected ${method} ${JSON.stringify(params)}`);
    },
    "Lead",
    {
      caps: { url: true },
      elicit: async (request) => {
        seen.push(request);
        return { action: "accept" };
      },
      complete: (id) => assert.equal(id, seen[0]?.elicitationId),
    },
  );
  assert.equal(text, "Signed in to GitHub.");
  assert.equal(text?.includes("ABCD-EFGH"), false);
  assert.equal(seen[0]?.mode, "url");
  assert.match(seen[0]?.message ?? "", /ABCD-EFGH/);
  assert.deepEqual(methods, ["logins/begin", "logins/wait"]);
});

test("a declined login is cancelled and a token from the core is not returned", async () => {
  const methods: string[] = [];
  await assert.rejects(
    callLoginTool(
      "request_login",
      { service: "gh" },
      async (method) => {
        methods.push(method);
        if (method === "logins/begin") throw new Error(`boom ${SECRET}`);
        return null;
      },
      "Lead",
      { caps: { url: true }, elicit: async () => ({ action: "accept" }) },
    ),
    (error: Error) => {
      assert.equal(error.message, "Login failed.");
      return true;
    },
  );

  const declined = callLoginTool(
    "request_login",
    { service: "codex" },
    async (method) => {
      methods.push(method);
      if (method === "logins/begin") {
        return { state: "prompt", id: "login-9", url: "https://auth.openai.com/codex/device" };
      }
      return null;
    },
    "Lead",
    { caps: { url: true }, elicit: async () => ({ action: "decline" }) },
  );
  await assert.rejects(declined, /declined/);
  assert.ok(methods.includes("logins/cancel"));
});

test("an oauth page is opened and the result carries no token", async () => {
  let opened = "";
  const text = await callLoginTool(
    "request_login",
    { service: "oauth", url: `https://accounts.example/authorize?code=${SECRET}` },
    async () => {
      throw new Error("oauth does not call the core");
    },
    "Lead",
    {
      caps: { url: true },
      elicit: async (request) => {
        opened = request.url;
        return { action: "accept" };
      },
    },
  );
  assert.equal(opened.includes(SECRET), true);
  assert.equal(text?.includes(SECRET), false);
  assert.match(text ?? "", /did not receive a token/);
  await assert.rejects(
    callLoginTool(
      "request_login",
      { service: "oauth", url: "http://example.com" },
      async () => null,
      "Lead",
      {
        caps: { url: true },
        elicit: async () => ({ action: "accept" }),
      },
    ),
    /https/,
  );
});

test("a client without URL elicitation cannot start a login", async () => {
  assert.deepEqual(readElicitCaps(undefined), { form: false, url: false });
  assert.deepEqual(readElicitCaps({ elicitation: {} }), { form: true, url: false });
  assert.deepEqual(readElicitCaps({ elicitation: { url: {} } }), { form: false, url: true });
  await assert.rejects(
    callLoginTool("request_login", { service: "gh" }, async () => null, "Lead", {
      caps: { url: false },
      elicit: async () => ({ action: "accept" }),
    }),
    /cannot open a browser/,
  );
  assert.equal(await callLoginTool("other", {}, async () => null, "Lead", undefined), undefined);
});
