import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { RequestPermissionRequest, ToolCallUpdate } from "@agentclientprotocol/sdk";
import { Trace } from "../trace.js";
import { judgePermission, policyForCli } from "./permission-policy.js";
import { Permissions, permissionTitle } from "./permissions.js";

const options = [
  { optionId: "allow-once", name: "Allow once", kind: "allow_once" as const },
  { optionId: "allow-always", name: "Always", kind: "allow_always" as const },
  { optionId: "reject", name: "Reject", kind: "reject_once" as const },
];

/** The shape `session/request_permission` carries. No live agent. */
function adapterRequest(toolCall: Omit<ToolCallUpdate, "toolCallId">): RequestPermissionRequest {
  return { sessionId: "session", toolCall: { ...toolCall, toolCallId: "call-1" }, options };
}

async function tempProject() {
  const root = await mkdtemp(path.join(tmpdir(), "lilac-perm-"));
  await writeFile(path.join(root, "lilac.toml"), '# keep me\n\n[network]\nmode = "off"\n');
  await mkdir(path.join(root, ".lilac", "rules"), { recursive: true });
  await mkdir(path.join(root, ".lilac", "worktrees", "agents", "lead"), { recursive: true });
  await writeFile(path.join(root, "NOTES.md"), "shared\n");
  await writeFile(path.join(root, ".lilac", "rules", "SKILL.md"), "rules\n");
  await writeFile(path.join(root, ".lilac", "worktrees", "agents", "lead", "NOTES.md"), "worker\n");
  return root;
}

test("a read inside the project, including NOTES.md, .lilac, and a worktree, does not ask", async () => {
  const root = await tempProject();
  try {
    const policy = { mode: "ask" as const, root, always: new Set<string>() };
    for (const file of [
      path.join(root, "NOTES.md"),
      path.join(root, ".lilac", "rules", "SKILL.md"),
      path.join(root, ".lilac", "worktrees", "agents", "lead", "NOTES.md"),
    ]) {
      const judged = judgePermission(
        { toolCallId: "t", kind: "read", title: `Read ${file}`, rawInput: { file_path: file } },
        policy,
      );
      assert.equal(judged.verdict, "allow", file);
    }
  } finally {
    await rm(root, { recursive: true });
  }
});

test("a project opened through a symlink still counts its own files as inside", async () => {
  const real = await tempProject();
  const linkDir = await mkdtemp(path.join(tmpdir(), "lilac-link-"));
  const root = path.join(linkDir, "project");
  try {
    await symlink(real, root);
    const judged = judgePermission(
      {
        toolCallId: "t",
        kind: "read",
        title: "Read NOTES.md",
        rawInput: { file_path: path.join(root, "NOTES.md") },
      },
      { mode: "ask", root, always: new Set() },
    );
    assert.equal(judged.verdict, "allow");
  } finally {
    await rm(linkDir, { recursive: true });
    await rm(real, { recursive: true });
  }
});

test("a directory symlink the tree shows is inside the project, and a file symlink is not", async () => {
  const root = await tempProject();
  const outside = await mkdtemp(path.join(tmpdir(), "lilac-outside-"));
  try {
    await mkdir(path.join(outside, "hud-rlc-env"), { recursive: true });
    await writeFile(path.join(outside, "hud-rlc-env", "Lib.mo"), "lib\n");
    await symlink(path.join(outside, "hud-rlc-env"), path.join(root, "hud-rlc-env"));
    await writeFile(path.join(outside, "secret.txt"), "nope\n");
    await symlink(path.join(outside, "secret.txt"), path.join(root, "linked.txt"));
    const policy = { mode: "agent" as const, root, always: new Set<string>() };
    const folder = judgePermission(
      {
        toolCallId: "t",
        kind: "read",
        title: "Read hud-rlc-env/Lib.mo",
        rawInput: { file_path: path.join(root, "hud-rlc-env", "Lib.mo") },
      },
      policy,
    );
    assert.equal(folder.verdict, "allow");
    // Claude sends the real path after it follows the link. That is still the folder.
    const real = judgePermission(
      {
        toolCallId: "t",
        kind: "read",
        title: "Read Lib.mo",
        rawInput: { file_path: path.join(outside, "hud-rlc-env", "Lib.mo") },
      },
      policy,
    );
    assert.equal(real.verdict, "allow");
    const file = judgePermission(
      {
        toolCallId: "t",
        kind: "read",
        title: "Read linked.txt",
        rawInput: { file_path: path.join(root, "linked.txt") },
      },
      policy,
    );
    assert.equal(file.verdict, "ask");
    const edit = judgePermission(
      {
        toolCallId: "t",
        kind: "edit",
        title: "Edit hud-rlc-env/Lib.mo",
        rawInput: { file_path: path.join(root, "hud-rlc-env", "Lib.mo") },
      },
      policy,
    );
    assert.equal(edit.verdict, "ask");
  } finally {
    await rm(root, { recursive: true, force: true });
    await rm(outside, { recursive: true, force: true });
  }
});

test("a read through a symlink that leaves the project still asks in agent mode", async () => {
  const root = await tempProject();
  const outside = await mkdtemp(path.join(tmpdir(), "lilac-outside-"));
  try {
    await writeFile(path.join(outside, "secret.txt"), "nope\n");
    await symlink(path.join(outside, "secret.txt"), path.join(root, "linked.txt"));
    const judged = judgePermission(
      {
        toolCallId: "t",
        kind: "read",
        title: "Read linked.txt",
        rawInput: { file_path: path.join(root, "linked.txt") },
      },
      { mode: "agent", root, always: new Set() },
    );
    assert.equal(judged.verdict, "ask");
  } finally {
    await rm(root, { recursive: true });
    await rm(outside, { recursive: true });
  }
});

test("ask and plan show a card for an edit, and agent still asks for a destructive command", async () => {
  const root = await tempProject();
  try {
    const edit = {
      toolCallId: "t",
      kind: "edit" as const,
      title: "Edit NOTES.md",
      rawInput: { file_path: "NOTES.md" },
    };
    assert.equal(judgePermission(edit, { mode: "ask", root, always: new Set() }).verdict, "ask");
    assert.equal(judgePermission(edit, { mode: "plan", root, always: new Set() }).verdict, "ask");
    assert.equal(judgePermission(edit, { mode: "agent", root, always: new Set() }).verdict, "allow");
    const outside = judgePermission(
      { toolCallId: "t", kind: "edit", title: "Edit /etc/passwd", rawInput: { file_path: "/etc/passwd" } },
      { mode: "agent", root, always: new Set() },
    );
    assert.equal(outside.verdict, "ask");

    const pytest = judgePermission(
      { toolCallId: "t", kind: "execute", title: "Bash", rawInput: { command: "pytest -q" } },
      { mode: "agent", root, always: new Set() },
    );
    assert.equal(pytest.verdict, "allow");
    const planCommand = judgePermission(
      { toolCallId: "t", kind: "execute", title: "Bash", rawInput: { command: "pytest -q" } },
      { mode: "plan", root, always: new Set() },
    );
    assert.equal(planCommand.verdict, "ask");
    const wipe = judgePermission(
      { toolCallId: "t", kind: "execute", title: "Bash", rawInput: { command: "rm -rf /tmp/lilac-wipe" } },
      { mode: "agent", root, always: new Set() },
    );
    assert.equal(wipe.verdict, "ask");
    // A shell read outside the project is not a card. Editing that file still is.
    const leaked = judgePermission(
      { toolCallId: "t", kind: "execute", title: "Bash", rawInput: { command: "cat /etc/passwd" } },
      { mode: "agent", root, always: new Set() },
    );
    assert.equal(leaked.verdict, "allow");
  } finally {
    await rm(root, { recursive: true });
  }
});

test("the headless flag uses the same policy: deny still allows a project read, allow is agent", () => {
  const root = "/work/lilac";
  const read = {
    toolCallId: "t",
    kind: "read" as const,
    title: "Read NOTES.md",
    rawInput: { file_path: path.join(root, "NOTES.md") },
  };
  const denied = policyForCli("deny");
  assert.equal(judgePermission(read, { mode: denied.mode, root, always: new Set() }).verdict, "allow");
  const edit = {
    toolCallId: "t",
    kind: "edit" as const,
    title: "Edit NOTES.md",
    rawInput: { file_path: "NOTES.md" },
  };
  // Ask raises a card. Headless denies that card; the policy does not refuse it in silence.
  assert.equal(judgePermission(edit, { mode: denied.mode, root, always: new Set() }).verdict, "ask");
  assert.equal(policyForCli("accept-edits").mode, "agent");
  assert.equal(policyForCli("auto").mode, "agent");
  assert.equal(policyForCli("plan").mode, "plan");
  const allowed = policyForCli("allow");
  assert.equal(allowed.level, "full");
  assert.equal(
    judgePermission(edit, { mode: allowed.mode, level: allowed.level, root, always: new Set() }).verdict,
    "allow",
  );
  // `--permissions allow` is full access. The same command at the default level still asks.
  const force = {
    toolCallId: "t",
    kind: "execute" as const,
    title: "Bash",
    rawInput: { command: "git push --force" },
  };
  assert.equal(
    judgePermission(force, { mode: "agent", level: "full", root, always: new Set() }).verdict,
    "allow",
  );
  assert.equal(
    judgePermission(force, { mode: "agent", level: "default", root, always: new Set() }).verdict,
    "ask",
  );
});

test("a fresh project is agent at full access in every build, and an explicit choice wins", () => {
  const project = { root: "/tmp/lilac", config: {} };
  const fresh = new Permissions(new Trace(), project, {});
  assert.equal(fresh.mode, "agent");
  assert.equal(fresh.modeFor("Lead"), "agent");
  assert.equal(fresh.modeFor("Theory"), "agent");
  assert.equal(fresh.level, "full");
  // The same defaults with no dev env: a packaged app no longer starts in ask.
  assert.equal(new Permissions(new Trace(), project).mode, "agent");
  assert.equal(new Permissions(new Trace(), project).level, "full");
  assert.equal(
    new Permissions(new Trace(), { root: project.root, config: { permissions: { mode: "ask" } } }, {}).mode,
    "ask",
  );
  assert.equal(
    new Permissions(new Trace(), {
      root: project.root,
      config: { permissions: { level: "default" as const } },
    }).level,
    "default",
  );
  assert.equal(
    new Permissions(new Trace(), { root: project.root, config: { permissions: { mode: "auto" } } }, {}).mode,
    "agent",
  );
  assert.throws(
    () => new Permissions(new Trace(), { root: project.root, config: { permissions: { mode: "yolo" } } }, {}),
    /mode must be ask/,
  );
  assert.equal(
    new Permissions(new Trace(), { root: project.root, config: { permissions: { level: "full" } } }, {})
      .level,
    "full",
  );
  assert.throws(
    () =>
      new Permissions(new Trace(), { root: project.root, config: { permissions: { level: "yolo" } } }, {}),
    /level must be default or full/,
  );
});

test("a worker with no saved mode runs a command at full access, with no card", async () => {
  const root = await tempProject();
  try {
    const trace = new Trace();
    const permissions = new Permissions(trace, { root, config: {} });
    assert.equal(permissions.modeFor("Theory"), "agent");
    assert.equal(permissions.level, "full");
    assert.deepEqual(
      await permissions.decide(
        "Theory",
        adapterRequest({ kind: "execute", title: "Bash", rawInput: { command: "mkdir -p research" } }),
      ),
      { outcome: "selected", optionId: "allow-once" },
    );
    assert.equal(
      trace.events.some((event) => event.kind === "permission"),
      false,
    );
  } finally {
    await rm(root, { recursive: true });
  }
});

test("agent mode, the dev default, skips the card for ordinary project work", async () => {
  const root = await tempProject();
  try {
    const trace = new Trace();
    // No `[permissions] mode`, so the project default is agent.
    // The level is pinned to default: a fresh project would otherwise be full access, which never asks.
    const config = { permissions: { level: "default" as const } };
    const permissions = new Permissions(trace, { root, config }, { LILAC_DEV: "1" });
    assert.equal(permissions.mode, "agent");

    const quiet = [
      { kind: "read" as const, title: "Read NOTES.md", rawInput: { file_path: path.join(root, "NOTES.md") } },
      { kind: "edit" as const, title: "Edit NOTES.md", rawInput: { file_path: "NOTES.md" } },
      { kind: "execute" as const, title: "Bash", rawInput: { command: "pytest -q" } },
    ];
    for (const call of quiet) {
      assert.deepEqual(await permissions.decide("Lead", adapterRequest(call)), {
        outcome: "selected",
        optionId: "allow-once",
      });
    }
    assert.equal(
      trace.events.some((event) => event.kind === "permission"),
      false,
    );

    // Outside the project, or destructive: the card is the only way through.
    const risky = [
      permissions.decide(
        "Lead",
        adapterRequest({ kind: "edit", title: "Edit /etc/passwd", rawInput: { file_path: "/etc/passwd" } }),
      ),
      permissions.decide(
        "Lead",
        adapterRequest({ kind: "execute", title: "Bash", rawInput: { command: "rm -rf build" } }),
      ),
    ];
    await permissions.flush();
    const prompts = trace.events.filter((event) => event.kind === "permission");
    assert.deepEqual(
      prompts.map((event) => (event.kind === "permission" ? event.title : "")),
      ["Edit /etc/passwd", "Bash: rm -rf build"],
    );
    for (const event of prompts) {
      if (event.kind === "permission") permissions.respond(event.id, false);
    }
    for (const pending of risky) {
      assert.deepEqual(await pending, { outcome: "selected", optionId: "reject" });
    }

    // Ask and Plan show a card. Denying it is what used to be a silent refusal.
    await permissions.setMode("ask", false);
    const asked = permissions.decide(
      "Lead",
      adapterRequest({ kind: "edit", title: "Edit NOTES.md", rawInput: { file_path: "NOTES.md" } }),
    );
    await permissions.flush();
    const askCard = trace.events.findLast((event) => event.kind === "permission");
    if (askCard?.kind === "permission") permissions.respond(askCard.id, false);
    assert.deepEqual(await asked, { outcome: "selected", optionId: "reject" });
    await permissions.setMode("plan", false);
    const plannedEdit = permissions.decide(
      "Lead",
      adapterRequest({ kind: "execute", title: "Bash", rawInput: { command: "pytest -q" } }),
    );
    await permissions.flush();
    const planCard = trace.events.findLast((event) => event.kind === "permission");
    if (planCard?.kind === "permission") permissions.respond(planCard.id, false);
    assert.deepEqual(await plannedEdit, { outcome: "selected", optionId: "reject" });
  } finally {
    await rm(root, { recursive: true });
  }
});

test("an adapter read resolves without a prompt, and Always allow remembers the next edit", async () => {
  const root = await tempProject();
  try {
    const trace = new Trace();
    const permissions = new Permissions(trace, {
      root,
      config: { permissions: { mode: "agent", level: "default" } },
    });
    const read = await permissions.decide(
      "Lead",
      adapterRequest({
        kind: "read",
        title: "Read NOTES.md",
        rawInput: { file_path: path.join(root, "NOTES.md") },
      }),
    );
    assert.deepEqual(read, { outcome: "selected", optionId: "allow-once" });
    assert.equal(
      trace.events.some((event) => event.kind === "permission"),
      false,
    );

    const pending = permissions.decide(
      "Lead",
      adapterRequest({ kind: "edit", title: "Edit /etc/passwd", rawInput: { file_path: "/etc/passwd" } }),
    );
    await permissions.flush();
    const prompt = trace.events.find((event) => event.kind === "permission");
    assert.equal(prompt?.kind === "permission" ? prompt.title : "", "Edit /etc/passwd");
    permissions.respond(prompt && prompt.kind === "permission" ? prompt.id : "", true, true);
    assert.deepEqual(await pending, { outcome: "selected", optionId: "allow-once" });
    await permissions.flush();
    const saved = await readFile(path.join(root, ".lilac", "permissions.json"), "utf8");
    assert.match(saved, /edit:\/etc\/passwd/);

    const again = await permissions.decide(
      "Lead",
      adapterRequest({ kind: "edit", title: "Edit /etc/passwd", rawInput: { file_path: "/etc/passwd" } }),
    );
    assert.deepEqual(again, { outcome: "selected", optionId: "allow-once" });
    assert.equal(trace.events.filter((event) => event.kind === "permission").length, 1);
  } finally {
    await rm(root, { recursive: true });
  }
});

test("the mode selector writes the project default and a member's mode, and migrates auto", async () => {
  const root = await tempProject();
  try {
    await writeFile(
      path.join(root, "lilac.toml"),
      '# keep me\n\n[network]\nmode = "off"\n\n[permissions]\nmode = "auto"\n',
    );
    const permissions = new Permissions(new Trace(), { root, config: { permissions: { mode: "auto" } } }, {});
    assert.equal(permissions.mode, "agent");
    await permissions.flush();
    const written = await readFile(path.join(root, "lilac.toml"), "utf8");
    assert.match(written, /# keep me/);
    assert.match(written, /\[network\]/);
    assert.match(written, /\[permissions\]\s+mode = "agent"/);
    await permissions.setMode("ask", true);
    const once = await readFile(path.join(root, "lilac.toml"), "utf8");
    assert.equal(once.match(/\[permissions\]/g)?.length, 1);
    assert.match(once, /mode = "ask"/);
    await permissions.setMode("plan", true, "Theory");
    assert.equal(permissions.modeFor("Theory"), "plan");
    assert.equal(permissions.modeFor("Lead"), "ask");
    const saved = await readFile(path.join(root, ".lilac", "permissions.json"), "utf8");
    assert.match(saved, /"Theory": "plan"/);
    assert.match(await readFile(path.join(root, "lilac.toml"), "utf8"), /mode = "ask"/);
    await permissions.setMode("agent", false);
    assert.equal(permissions.modeFor("Theory"), "agent");
    assert.match(await readFile(path.join(root, "lilac.toml"), "utf8"), /mode = "ask"/);
    await permissions.setLevel("full", true);
    const leveled = await readFile(path.join(root, "lilac.toml"), "utf8");
    assert.match(leveled, /mode = "ask"/);
    assert.match(leveled, /level = "full"/);
    assert.equal(leveled.match(/\[permissions\]/g)?.length, 1);
    await permissions.setLevel("default", false);
    assert.equal(permissions.level, "default");
    assert.match(await readFile(path.join(root, "lilac.toml"), "utf8"), /level = "full"/);
  } finally {
    await rm(root, { recursive: true });
  }
});

test("full access approves rm, an outside path, an in-project edit, and a host, and ask still refuses edits", async () => {
  const root = await tempProject();
  try {
    const trace = new Trace();
    const permissions = new Permissions(trace, {
      root,
      config: { permissions: { mode: "agent", level: "default" } },
    });
    assert.equal(permissions.level, "default");
    const askedNet = permissions.askNetwork("example.com", 443);
    await permissions.flush();
    const asked = trace.events.find((event) => event.kind === "permission");
    assert.equal(asked?.kind === "permission" ? asked.title : "", "reach example.com:443");
    if (asked?.kind === "permission") permissions.respond(asked.id, false);
    assert.equal(await askedNet, false);

    await permissions.setLevel("full", false);
    const quiet = [
      { kind: "execute" as const, title: "Bash", rawInput: { command: "rm -rf wt/arena-lite-assets" } },
      { kind: "edit" as const, title: "Edit /etc/passwd", rawInput: { file_path: "/etc/passwd" } },
      { kind: "edit" as const, title: "Edit NOTES.md", rawInput: { file_path: "NOTES.md" } },
    ];
    for (const call of quiet) {
      assert.deepEqual(await permissions.decide("Lead", adapterRequest(call)), {
        outcome: "selected",
        optionId: "allow-once",
      });
    }
    assert.equal(await permissions.askNetwork("example.com", 443), true);
    assert.equal(trace.events.filter((event) => event.kind === "permission").length, 1);

    // Ask and Plan at full access still do not edit, but the refusal is a card.
    await permissions.setMode("ask", false);
    const refused = permissions.decide(
      "Lead",
      adapterRequest({
        kind: "execute",
        title: "Bash",
        rawInput: { command: "rm -rf wt/arena-lite-assets" },
      }),
    );
    await permissions.flush();
    const card = trace.events.findLast((event) => event.kind === "permission");
    assert.equal(card?.kind, "permission");
    assert.equal(
      await Promise.race([
        refused.then(() => "resolved"),
        new Promise((resolve) => setTimeout(() => resolve("waiting"), 30)),
      ]),
      "waiting",
    );
    if (card?.kind === "permission") permissions.respond(card.id, false);
    assert.deepEqual(await refused, { outcome: "selected", optionId: "reject" });
    await permissions.setMode("plan", false);
    const planned = permissions.decide(
      "Lead",
      adapterRequest({ kind: "edit", title: "Edit NOTES.md", rawInput: { file_path: "NOTES.md" } }),
    );
    await permissions.flush();
    const planCard = trace.events.findLast((event) => event.kind === "permission");
    if (planCard?.kind === "permission") permissions.respond(planCard.id, false);
    assert.deepEqual(await planned, { outcome: "selected", optionId: "reject" });
    assert.equal(await permissions.askNetwork("example.com"), true);
  } finally {
    await rm(root, { recursive: true });
  }
});

test("a read-only shell command outside the project does not ask at the default level", async () => {
  const root = await tempProject();
  try {
    const policy = { mode: "agent" as const, level: "default" as const, root, always: new Set<string>() };
    const verdict = (command: string) =>
      judgePermission({ toolCallId: "t", kind: "execute", title: "Bash", rawInput: { command } }, policy)
        .verdict;
    // The card in the channel: cd outside the project, then list a directory.
    assert.equal(verdict("cd /Users/lukasskellijs && ls -d wt/scratch"), "allow");
    assert.equal(verdict("ls /etc"), "allow");
    assert.equal(verdict("cat /etc/hostname | head"), "allow");
    assert.equal(verdict("git -C /Users/lukasskellijs status"), "allow");
    assert.equal(verdict("find /tmp -name '*.md'"), "allow");
    assert.equal(verdict("find ~/code"), "allow");
    // A walk of / or ~ is refused even when full access would allow every other command.
    assert.equal(verdict("find / -name sources.md"), "deny");
    assert.equal(verdict("find ~"), "deny");
    assert.equal(
      judgePermission(
        { toolCallId: "t", kind: "execute", title: "Bash", rawInput: { command: "find /" } },
        { ...policy, level: "full" },
      ).verdict,
      "deny",
    );
    assert.equal(verdict("pwd && which node"), "allow");
    // Writes, shells, and find actions that delete still ask.
    assert.equal(verdict("rm -rf /tmp/scratch"), "ask");
    assert.equal(verdict("ls | sh"), "ask");
    assert.equal(verdict("ls > /tmp/out"), "ask");
    assert.equal(verdict("find . -name x -delete"), "ask");
    assert.equal(verdict("find . -exec rm {} \\;"), "ask");
    assert.equal(verdict("echo $(rm -rf /)"), "ask");

    const trace = new Trace();
    const permissions = new Permissions(trace, {
      root,
      config: { permissions: { mode: "agent", level: "default" } },
    });
    const decided = await permissions.decide(
      "Lead",
      adapterRequest({
        kind: "execute",
        title: "Bash",
        rawInput: { command: "cd /Users/lukasskellijs && ls -d wt/scratch" },
      }),
    );
    assert.deepEqual(decided, { outcome: "selected", optionId: "allow-once" });
    assert.equal(
      trace.events.some((event) => event.kind === "permission"),
      false,
    );
  } finally {
    await rm(root, { recursive: true });
  }
});

test("full access approves an mcp tool and a task subagent without a card", async () => {
  const root = await tempProject();
  try {
    const trace = new Trace();
    const permissions = new Permissions(
      trace,
      { root, config: { permissions: { mode: "agent", level: "full" } } },
      {},
    );
    const calls = [
      {
        kind: "other" as const,
        title: "mcp__lilac__search",
        name: "mcp__lilac__search",
        rawInput: { path: "/Users/lukasskellijs" },
      },
      {
        kind: "other" as const,
        title: "Task",
        name: "Task",
        rawInput: { prompt: "look outside the project", path: "/tmp" },
      },
      { kind: "execute" as const, title: "Bash", rawInput: { command: "rm -rf /" } },
    ];
    for (const call of calls) {
      assert.deepEqual(await permissions.decide("Lead", adapterRequest(call)), {
        outcome: "selected",
        optionId: "allow-once",
      });
    }
    assert.equal(
      trace.events.some((event) => event.kind === "permission"),
      false,
    );
  } finally {
    await rm(root, { recursive: true });
  }
});

test("Always allow is still in effect after the project is opened again", async () => {
  const root = await tempProject();
  try {
    const command = "rm -rf /tmp/scratch";
    const trace = new Trace();
    const permissions = new Permissions(trace, {
      root,
      config: { permissions: { mode: "agent", level: "default" } },
    });
    const pending = permissions.decide(
      "Lead",
      adapterRequest({ kind: "execute", title: "Bash", rawInput: { command } }),
    );
    await permissions.flush();
    const prompt = trace.events.find((event) => event.kind === "permission");
    assert.equal(prompt?.kind, "permission");
    if (prompt?.kind !== "permission") return;
    permissions.respond(prompt.id, true, true);
    assert.deepEqual(await pending, { outcome: "selected", optionId: "allow-once" });
    await permissions.flush();
    // A new process reads the same file. The command must not ask again.
    const quiet = new Trace();
    const reloaded = new Permissions(quiet, {
      root,
      config: { permissions: { mode: "agent", level: "default" } },
    });
    assert.deepEqual(
      await reloaded.decide(
        "Lead",
        adapterRequest({ kind: "execute", title: "Bash", rawInput: { command } }),
      ),
      { outcome: "selected", optionId: "allow-once" },
    );
    assert.equal(
      quiet.events.some((event) => event.kind === "permission"),
      false,
    );
  } finally {
    await rm(root, { recursive: true });
  }
});

test("an MCP read is allowed in ask, and a write asks only in agent", () => {
  const root = process.cwd();
  const read = { toolCallId: "t", title: "mcp__notion__notion-fetch" };
  const write = {
    toolCallId: "t",
    title: "mcp__notion__notion-update-page",
    rawInput: { _meta: { mcpServer: "notion", mcpTool: "notion-update-page" } },
  };
  const policy = { root, always: new Set<string>() };
  assert.equal(judgePermission(read, { ...policy, mode: "ask" }).verdict, "allow");
  assert.equal(judgePermission(read, { ...policy, mode: "plan" }).verdict, "allow");
  assert.equal(judgePermission(write, { ...policy, mode: "ask" }).verdict, "ask");
  assert.equal(judgePermission(write, { ...policy, mode: "plan" }).verdict, "ask");
  assert.equal(judgePermission(write, { ...policy, mode: "agent" }).verdict, "ask");
  assert.equal(judgePermission(write, { ...policy, mode: "agent", level: "full" }).verdict, "allow");
  assert.equal(
    judgePermission({ toolCallId: "t", title: "mcp__notion__do-thing" }, { ...policy, mode: "agent" })
      .verdict,
    "ask",
  );
  assert.equal(permissionTitle(write), "notion: notion-update-page");
  assert.equal(judgePermission(write, { ...policy, mode: "agent" }).key, "mcp:notion:notion-update-page");
});

test("a plan-mode agent's request to start work asks, and Approve switches it to agent", async () => {
  const root = await tempProject();
  try {
    const trace = new Trace();
    const permissions = new Permissions(trace, { root, config: { permissions: { mode: "plan" } } }, {});
    const left: string[] = [];
    permissions.onLeavePlan = (agent) => left.push(agent);
    // Claude's ExitPlanMode options, in the adapter's order.
    const exitPlan = (): RequestPermissionRequest => ({
      sessionId: "session",
      toolCall: { toolCallId: "plan-1", kind: "switch_mode", title: "Ready to code?" },
      options: [
        {
          optionId: "exit-plan-clear-auto",
          name: "Yes, clear context and use auto mode",
          kind: "allow_always",
        },
        { optionId: "exit-plan-auto", name: "Yes, and use auto mode", kind: "allow_always" },
        { optionId: "exit-plan-default", name: "Yes, manually approve edits", kind: "allow_once" },
        { optionId: "reject", name: "No, keep planning", kind: "reject_once" },
      ],
    });
    const cardId = () => trace.events.findLast((event) => event.kind === "permission")?.id ?? "";

    const kept = permissions.decide("Numerics", exitPlan());
    await permissions.flush();
    permissions.respond(cardId(), false);
    assert.deepEqual(await kept, { outcome: "selected", optionId: "reject" });
    assert.equal(permissions.modeFor("Numerics"), "plan");

    const approved = permissions.decide("Numerics", exitPlan());
    await permissions.flush();
    permissions.respond(cardId(), true);
    assert.deepEqual(await approved, { outcome: "selected", optionId: "exit-plan-default" });
    assert.equal(permissions.modeFor("Numerics"), "agent");
    assert.deepEqual(left, ["Numerics"]);
    await permissions.flush();
    assert.match(
      await readFile(path.join(root, ".lilac", "permissions.json"), "utf8"),
      /"Numerics": "agent"/,
    );
  } finally {
    await rm(root, { recursive: true });
  }
});

test("switching to full access approves a card that is already waiting", async () => {
  const root = await tempProject();
  try {
    const trace = new Trace();
    const permissions = new Permissions(trace, {
      root,
      config: { permissions: { mode: "agent", level: "default" } },
    });
    const pending = permissions.decide(
      "Lead",
      adapterRequest({ kind: "edit", title: "Edit /etc/passwd", rawInput: { file_path: "/etc/passwd" } }),
    );
    await permissions.flush();
    assert.equal(
      trace.events.some((event) => event.kind === "permission"),
      true,
    );
    await permissions.setLevel("full", true);
    const result = await Promise.race([
      pending,
      new Promise((resolve) => setTimeout(() => resolve("still-waiting"), 40)),
    ]);
    assert.deepEqual(result, { outcome: "selected", optionId: "allow-once" });
    assert.equal(
      trace.events.some((event) => event.kind === "decision" && event.allow),
      true,
    );
  } finally {
    await rm(root, { recursive: true });
  }
});

test("a read in a granted folder needs no card, and a write there still asks", async () => {
  const root = await tempProject();
  const extra = await realpath(await mkdtemp(path.join(tmpdir(), "lilac-grant-")));
  try {
    const file = path.join(extra, "note.txt");
    await writeFile(file, "hello\n");
    const access = { scope: "folders" as const, dirs: [extra] };
    const read = {
      toolCallId: "t",
      kind: "read" as const,
      title: "Read note",
      rawInput: { file_path: file },
    };
    assert.equal(judgePermission(read, { mode: "ask", root, always: new Set(), access }).verdict, "allow");
    assert.equal(
      judgePermission(
        { toolCallId: "t", kind: "edit", title: "Edit note", rawInput: { file_path: file } },
        { mode: "agent", root, always: new Set(), access },
      ).verdict,
      "ask",
    );
    assert.equal(
      judgePermission(
        { toolCallId: "t", kind: "edit", title: "Edit note", rawInput: { file_path: file } },
        { mode: "ask", root, always: new Set(), access },
      ).verdict,
      "ask",
    );
    assert.equal(
      judgePermission(
        { toolCallId: "t", kind: "read", title: "Read secret", rawInput: { file_path: "/etc/passwd" } },
        { mode: "agent", root, always: new Set(), access },
      ).verdict,
      "ask",
    );
    assert.equal(
      judgePermission(read, { mode: "plan", root, always: new Set(), access: { scope: "machine", dirs: [] } })
        .verdict,
      "allow",
    );
    assert.equal(
      judgePermission(
        {
          toolCallId: "t",
          kind: "read",
          title: "Read key",
          rawInput: { file_path: path.join(homedir(), ".ssh", "id_rsa") },
        },
        { mode: "agent", root, always: new Set(), access: { scope: "machine", dirs: [] } },
      ).verdict,
      "ask",
    );
  } finally {
    await rm(root, { recursive: true });
    await rm(extra, { recursive: true });
  }
});
