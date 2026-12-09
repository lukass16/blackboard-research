import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { Trace } from "../trace.js";
import { launchAgent } from "./launch.js";
import { echoAgent } from "./registry.js";
import { acpModeId, liveBypass, opencodeAccessEnv, startSession, writeProjectFile } from "./session.js";

async function project() {
  return realpath(await mkdtemp(path.join(tmpdir(), "lilac-session-")));
}

test("a claude session disables Claude's auto-memory", async () => {
  const dir = await project();
  const envFile = path.join(dir, "env.json");
  const session = await launchAgent({
    name: "Lead",
    spec: { ...echoAgent, env: { ...echoAgent.env, LILAC_ECHO_ENV: envFile } },
    harness: "claude-code",
    cwd: dir,
    trace: new Trace(),
    mcpServers: [],
    onUpdate() {},
    onPermission: async () => ({ outcome: "cancelled" }),
  });
  try {
    await session.prompt("hi");
    const seen = JSON.parse(await readFile(envFile, "utf8")) as { CLAUDE_CODE_DISABLE_AUTO_MEMORY: string };
    assert.equal(seen.CLAUDE_CODE_DISABLE_AUTO_MEMORY, "1");
  } finally {
    session.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("a missing adapter binary fails the session instead of exiting the core", async () => {
  const crashes: unknown[] = [];
  const onCrash = (error: unknown) => crashes.push(error);
  process.on("uncaughtException", onCrash);
  try {
    await assert.rejects(
      startSession(
        { command: "lilac-no-such-adapter" },
        {
          cwd: process.cwd(),
          mcpServers: [],
          onUpdate() {},
          onPermission: async () => ({ outcome: "cancelled" }),
        },
      ),
      /ENOENT|lilac-no-such-adapter/,
    );
    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.equal(crashes.length, 0);
  } finally {
    process.off("uncaughtException", onCrash);
  }
});

test("claude plan mode is sent to the fake adapter, and a harness without modes is not", async () => {
  const dir = await project();
  const modeFile = path.join(dir, "mode.txt");
  const initialFile = path.join(dir, "initial.txt");
  const spec = {
    ...echoAgent,
    env: {
      ...echoAgent.env,
      LILAC_ECHO_MODES: "default,plan,acceptEdits,bypassPermissions,read-only,agent,agent-full-access",
      LILAC_ECHO_MODE: modeFile,
      LILAC_ECHO_INITIAL: initialFile,
    },
  };
  const launch = (
    harness: "claude-code" | "codex" | "opencode",
    mode: "ask" | "plan" | "agent",
    level: "default" | "full" = "default",
  ) =>
    launchAgent({
      name: "Lead",
      spec,
      harness,
      cwd: dir,
      mode,
      level,
      trace: new Trace(),
      mcpServers: [],
      onUpdate() {},
      onPermission: async () => ({ outcome: "cancelled" }),
    });
  const open: { close: () => void }[] = [];
  try {
    assert.equal(acpModeId("claude-code", "plan"), "plan");
    assert.equal(acpModeId("claude-code", "plan", "full"), "plan");
    assert.equal(acpModeId("claude-code", "ask", "full"), "default");
    assert.equal(acpModeId("claude-code", "agent"), "default");
    assert.equal(acpModeId("claude-code", "agent", "full"), "bypassPermissions");
    assert.equal(acpModeId("codex", "plan", "full"), "read-only");
    assert.equal(acpModeId("codex", "ask", "full"), "read-only");
    assert.equal(acpModeId("codex", "agent"), "agent");
    assert.equal(acpModeId("codex", "agent", "full"), "agent-full-access");
    assert.equal(acpModeId("opencode", "agent", "full"), undefined);
    assert.equal(liveBypass("bypassPermissions", []), undefined);
    assert.equal(liveBypass("bypassPermissions", [undefined]), undefined);
    assert.equal(liveBypass("bypassPermissions", ["bypassPermissions"]), true);
    assert.equal(liveBypass("bypassPermissions", ["default"]), false);
    assert.equal(liveBypass("bypassPermissions", ["bypassPermissions", "default"]), false);
    assert.equal(liveBypass(undefined, ["default"]), undefined);
    const allow = opencodeAccessEnv("opencode", "agent", "full", '{"model":"a/b"}');
    assert.equal(JSON.parse(allow?.OPENCODE_CONFIG_CONTENT ?? "{}").permission, "allow");
    assert.equal(JSON.parse(allow?.OPENCODE_CONFIG_CONTENT ?? "{}").model, "a/b");
    const reading = opencodeAccessEnv("opencode", "ask", "full", undefined);
    assert.equal(JSON.parse(reading?.OPENCODE_CONFIG_CONTENT ?? "{}").permission.edit, "deny");
    assert.equal(JSON.parse(reading?.OPENCODE_CONFIG_CONTENT ?? "{}").permission.bash, "deny");
    assert.equal(opencodeAccessEnv("opencode", "agent", "default", '{"model":"a/b"}'), undefined);
    assert.equal(opencodeAccessEnv("claude-code", "agent", "full", undefined), undefined);

    const planned = await launch("claude-code", "plan");
    open.push(planned);
    assert.equal(await readFile(modeFile, "utf8"), "plan");
    assert.equal(planned.modeId(), "plan");
    assert.equal(await planned.setMode("default"), true);
    assert.equal(planned.modeId(), "default");
    assert.equal(await readFile(modeFile, "utf8"), "default");
    // A mode the harness did not advertise does not stick, so the composer can say so.
    assert.equal(await planned.setMode("not-a-mode"), false);
    assert.equal(planned.modeId(), "default");
    planned.close();

    await rm(modeFile);
    const codex = await launch("codex", "agent");
    open.push(codex);
    assert.equal(await readFile(modeFile, "utf8"), "agent");
    assert.equal(await readFile(initialFile, "utf8"), "agent");
    codex.close();

    await rm(modeFile, { force: true });
    const claudeFull = await launch("claude-code", "agent", "full");
    open.push(claudeFull);
    assert.equal(await readFile(modeFile, "utf8"), "bypassPermissions");
    claudeFull.close();

    await rm(modeFile, { force: true });
    await rm(initialFile, { force: true });
    const codexFull = await launch("codex", "agent", "full");
    open.push(codexFull);
    assert.equal(await readFile(modeFile, "utf8"), "agent-full-access");
    assert.equal(await readFile(initialFile, "utf8"), "agent-full-access");
    codexFull.close();

    await rm(modeFile, { force: true });
    const claudePlan = await launch("claude-code", "plan", "full");
    open.push(claudePlan);
    assert.equal(await readFile(modeFile, "utf8"), "plan");
    claudePlan.close();

    const configFile = path.join(dir, "access.json");
    const opencodeFull = await launchAgent({
      name: "Lead",
      spec: {
        ...spec,
        env: {
          ...spec.env,
          OPENCODE_CONFIG_CONTENT: JSON.stringify({ model: "a/b" }),
          LILAC_ECHO_ENV: configFile,
        },
      },
      harness: "opencode",
      cwd: dir,
      mode: "agent",
      level: "full",
      trace: new Trace(),
      mcpServers: [],
      onUpdate() {},
      onPermission: async () => ({ outcome: "cancelled" }),
    });
    open.push(opencodeFull);
    await opencodeFull.prompt("hi");
    const seen = JSON.parse(await readFile(configFile, "utf8")) as { OPENCODE_CONFIG_CONTENT: string };
    const opencodeConfig = JSON.parse(seen.OPENCODE_CONFIG_CONTENT) as { permission: string; model: string };
    assert.equal(opencodeConfig.permission, "allow");
    assert.equal(opencodeConfig.model, "a/b");
    opencodeFull.close();

    await rm(modeFile, { force: true });
    const quiet = await launch("opencode", "agent");
    open.push(quiet);
    assert.equal(await readFile(modeFile, "utf8").catch(() => ""), "");
    quiet.close();
  } finally {
    for (const session of open) session.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("ask refuses a client write from the fake adapter, and agent allows it inside the project", async () => {
  const dir = await project();
  const file = path.join(dir, "NOTES.md");
  const launch = (writes: boolean) =>
    startSession(echoAgent, {
      cwd: dir,
      mcpServers: [],
      writesAllowed: () => writes,
      onUpdate() {},
      onPermission: async () => ({ outcome: "cancelled" }),
    });
  let ask: Awaited<ReturnType<typeof launch>> | undefined;
  let acting: Awaited<ReturnType<typeof launch>> | undefined;
  try {
    const asking = await launch(false);
    ask = asking;
    await assert.rejects(() => asking.prompt("write NOTES.md"), /does not edit/);
    await assert.rejects(() => readFile(file, "utf8"), /ENOENT/);
    ask.close();
    ask = undefined;
    acting = await launch(true);
    await acting.prompt(`write ${file}`);
    assert.equal(await readFile(file, "utf8"), "edited\n");
  } finally {
    ask?.close();
    acting?.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("a session is told about a directory symlink whose target sits outside the project", async () => {
  const dir = await project();
  const outside = await project();
  const recorded = path.join(dir, "session.json");
  try {
    await mkdir(path.join(outside, "hud-rlc-env"), { recursive: true });
    await writeFile(path.join(outside, "hud-rlc-env", "Lib.mo"), "lib\n");
    await symlink(path.join(outside, "hud-rlc-env"), path.join(dir, "hud-rlc-env"));
    await writeFile(path.join(dir, "GridInverterFRT.mo"), "model\n");
    process.env.LILAC_ECHO_DIRS = recorded;
    // The folders go as `additionalDirectories` only when the agent advertises them.
    process.env.LILAC_ECHO_EXTRA_DIRS = "1";
    const session = await startSession(echoAgent, {
      cwd: dir,
      mcpServers: [],
      onUpdate() {},
      onPermission: async () => ({ outcome: "cancelled" }),
    });
    try {
      const seen = JSON.parse(await readFile(recorded, "utf8")) as {
        cwd: string;
        additionalDirectories: string[];
      };
      assert.equal(seen.cwd, dir);
      assert.deepEqual(seen.additionalDirectories, [await realpath(path.join(outside, "hud-rlc-env"))]);
    } finally {
      session.close();
    }
  } finally {
    delete process.env.LILAC_ECHO_DIRS;
    delete process.env.LILAC_ECHO_EXTRA_DIRS;
    await rm(dir, { recursive: true, force: true });
    await rm(outside, { recursive: true, force: true });
  }
});

test("an agent write outside the project is refused, even through a symlink", async () => {
  const dir = await project();
  const outside = await project();
  try {
    await writeFile(path.join(outside, "keep.txt"), "original");
    await symlink(outside, path.join(dir, "link"));
    await assert.rejects(
      writeProjectFile(dir, path.join(outside, "keep.txt"), "changed"),
      /Outside the project/,
    );
    await assert.rejects(writeProjectFile(dir, "link/keep.txt", "changed"), /Outside the project/);
    assert.equal(await readFile(path.join(outside, "keep.txt"), "utf8"), "original");
    await writeProjectFile(dir, path.join(outside, "keep.txt"), "changed", true);
    assert.equal(await readFile(path.join(outside, "keep.txt"), "utf8"), "changed");
    await writeProjectFile(dir, "inside.txt", "ok");
    assert.equal(await readFile(path.join(dir, "inside.txt"), "utf8"), "ok");
  } finally {
    await rm(dir, { recursive: true });
    await rm(outside, { recursive: true });
  }
});

test("granted folders are sent as additional directories when the agent accepts them", async () => {
  const dir = await project();
  const extra = await project();
  const seen = path.join(dir, "new.json");
  const quiet = path.join(dir, "quiet.json");
  const launch = (file: string, extraDirs: boolean) =>
    launchAgent({
      name: "Lead",
      spec: {
        ...echoAgent,
        env: {
          ...echoAgent.env,
          ...(extraDirs ? { LILAC_ECHO_EXTRA_DIRS: "1" } : {}),
          LILAC_ECHO_NEW: file,
        },
      },
      harness: "claude-code",
      cwd: dir,
      mode: "agent",
      level: "default",
      access: () => ({ scope: "folders", dirs: [extra] }),
      trace: new Trace(),
      mcpServers: [],
      onUpdate() {},
      onPermission: async () => ({ outcome: "cancelled" }),
    });
  let advertised: Awaited<ReturnType<typeof launch>> | undefined;
  let legacy: Awaited<ReturnType<typeof launch>> | undefined;
  try {
    advertised = await launch(seen, true);
    assert.deepEqual(JSON.parse(await readFile(seen, "utf8")), {
      additionalDirectories: [extra],
      additionalRoots: [extra],
    });
    advertised.close();
    advertised = undefined;
    legacy = await launch(quiet, false);
    assert.deepEqual(JSON.parse(await readFile(quiet, "utf8")), {
      additionalDirectories: null,
      additionalRoots: [extra],
    });
  } finally {
    advertised?.close();
    legacy?.close();
    await rm(dir, { recursive: true, force: true });
    await rm(extra, { recursive: true, force: true });
  }
});
