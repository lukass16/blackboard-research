import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { Channel, type ChannelTurn, renderPrompt } from "../channel/engine.js";
import { rosterFromConfig } from "../channel/roster.js";
import { foldThreads } from "../channel/threads.js";
import type { CoreCall } from "../research/mcp.js";
import { Trace } from "../trace.js";
import { callMemoryTool, MEMORY_TOOLS } from "./mcp.js";
import { memoryHandlers } from "./rpc.js";
import {
  appendMemory,
  listTopics,
  loadMemory,
  memoryLimit,
  readMemory,
  renameMemory,
  rewriteMemory,
} from "./store.js";

const inTemp = async (run: (root: string) => Promise<void>) => {
  const root = await mkdtemp(path.join(tmpdir(), "lilac-memory-"));
  try {
    await run(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
};

// The tools against the core's handlers, without a server. The caller is whoever `agent` names.
const toolCall = (root: string, channel: Pick<Channel, "threadForNotes" | "noteSaved">): CoreCall => {
  const handlers = memoryHandlers(root, channel, (name) => name) as unknown as Record<
    string,
    (params: unknown) => unknown
  >;
  return async (method, params) => handlers[method]?.(params);
};

const noThreads = { threadForNotes: () => "", noteSaved: () => {} };

test("a save lands only in the caller's folder, whatever the arguments say", () =>
  inTemp(async (root) => {
    const call = toolCall(root, noThreads);
    await callMemoryTool("remember", { text: "gamma is 0.2", agent: "Other" }, call, "Theory");
    await callMemoryTool("remember", { text: "check the tail", where: "notepad" }, call, "Theory");
    await callMemoryTool(
      "remember",
      { text: "# Derivation\nstep 1", where: "topic", name: "Gamma Fit" },
      call,
      "Theory",
    );
    assert.equal(await readMemory(root, "Theory"), "gamma is 0.2\n");
    assert.deepEqual(await readdir(path.join(root, ".lilac", "memory")), ["Theory"]);
    assert.deepEqual(await listTopics(root, "Theory"), [{ name: "gamma-fit", title: "Derivation" }]);
    assert.equal(await callMemoryTool("recall", {}, call, "Experimenter"), "(empty)");
    await assert.rejects(callMemoryTool("remember", { text: "x" }, call), /only for channel members/);
    await assert.rejects(
      callMemoryTool("remember", { text: "x", where: "diary" }, call, "Theory"),
      /where is one of/,
    );
    assert.ok(MEMORY_TOOLS.every((tool) => tool.name !== "agent"));
  }));

test("a full file refuses with its text, and a rewrite keeps the old version", () =>
  inTemp(async (root) => {
    const ref = { agent: "Theory", scope: "notepad" } as const;
    const full = "x".repeat(memoryLimit("notepad") - 1);
    await rewriteMemory(root, ref, full, 1);
    await assert.rejects(
      appendMemory(root, ref, "one more line"),
      (error: Error) =>
        error.message.includes(`limit of ${memoryLimit("notepad")}`) && error.message.includes(full),
    );
    assert.equal((await readMemory(root, "Theory", "notepad")).trim(), full);

    await rewriteMemory(root, ref, "short", 2);
    await appendMemory(root, ref, "now it fits");
    assert.equal(await readMemory(root, "Theory", "notepad"), "short\nnow it fits\n");
    const history = path.join(root, ".lilac", "memory", "Theory", ".history");
    const [kept] = await readdir(history);
    assert.equal((await readFile(path.join(history, kept ?? ""), "utf8")).trim(), full);
  }));

test("an old <Agent>.md moves into the folder once, and a rename carries the folder", () =>
  inTemp(async (root) => {
    const dir = path.join(root, ".lilac", "memory");
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, "Theory.md"), "old memory\n");
    assert.equal(await readMemory(root, "Theory"), "old memory\n");
    assert.deepEqual(await readdir(dir), ["Theory"]);

    await renameMemory(root, "Theory", "Maths");
    assert.equal(await readMemory(root, "Maths"), "old memory\n");
    assert.equal(await readMemory(root, "Theory"), "");
  }));

test("the first prompt carries memory, notepad and topic titles", () =>
  inTemp(async (root) => {
    await appendMemory(root, { agent: "Lead", scope: "memory" }, "gamma is 0.2");
    await appendMemory(root, { agent: "Lead", scope: "notepad" }, "rerun the fit");
    await appendMemory(root, { agent: "Lead", scope: "topic", name: "bound" }, "# Upper bound\nproof");
    const [lead] = rosterFromConfig({});
    assert.ok(lead);
    const prompt = renderPrompt(lead, [lead], [], { first: true, memory: await loadMemory(root, "Lead") });
    assert.match(prompt, /Your memory[^\n]*\ngamma is 0\.2/);
    assert.match(prompt, /Your notepad[^\n]*\nrerun the fit/);
    assert.match(prompt, /- bound: Upper bound/);
    assert.doesNotMatch(prompt, /proof/);
  }));

test("notes of thread A never reach a turn in thread B, and an agent's own save is not echoed", () =>
  inTemp(async (root) => {
    const prompts: { thread?: string; prompt: string }[] = [];
    const channel: Channel = new Channel({
      roster: rosterFromConfig({}),
      trace: new Trace(),
      readSummary: async () => "",
      readThreadNotes: (agent, thread) => readMemory(root, agent, "thread", thread),
      cwd: async () => root,
      run: async (turn: ChannelTurn) => {
        prompts.push({ thread: turn.thread, prompt: turn.prompt });
        const call = toolCall(root, channel);
        // Numerics saves a note in whichever thread it is working in (no name needed).
        if (turn.member.name === "Numerics" && turn.prompt.includes("start"))
          await callMemoryTool(
            "remember",
            { text: `secret of ${turn.thread}`, where: "thread" },
            call,
            "Numerics",
          );
        return "ok";
      },
      emit: () => {},
    });
    channel.send("thread: alpha\n@Numerics\nstart");
    channel.send("thread: beta\n@Numerics\nstart");
    await channel.settled();

    const [alpha, beta] = foldThreads(channel.history());
    assert.ok(alpha && beta);
    assert.equal((await readMemory(root, "Numerics", "thread", alpha.id)).trim(), `secret of ${alpha.id}`);
    assert.equal((await readMemory(root, "Numerics", "thread", beta.id)).trim(), `secret of ${beta.id}`);

    // Alpha's next turn carries alpha's note only, and a person's later edit is sent, not Numerics' own save.
    prompts.length = 0;
    await rewriteMemory(root, { agent: "Numerics", scope: "thread", name: alpha.id }, "edited by a person");
    channel.send("@Numerics again", [], alpha.id);
    await channel.settled();
    const turn = prompts.find((item) => item.thread === alpha.id);
    assert.match(turn?.prompt ?? "", /Your notes for this thread\nedited by a person/);
    assert.doesNotMatch(turn?.prompt ?? "", /secret of beta/);

    // A thread the agent is not in has no notes for it.
    await assert.rejects(
      callMemoryTool("recall", { where: "thread", name: "nowhere" }, toolCall(root, channel), "Numerics"),
      /not in a thread/,
    );
  }));

test("a person can list, read, edit and restore an agent's files, and every edit keeps the old text", () =>
  inTemp(async (root) => {
    const handlers = memoryHandlers(root, noThreads, (name) => name);
    const target = { agent: "Theory", scope: "memory" } as const;
    await appendMemory(root, target, "gamma is 0.2");
    await appendMemory(root, { agent: "Theory", scope: "topic", name: "bound" }, "# Upper bound\nproof");

    const files = await handlers["memory/files"]({ agent: "Theory" });
    assert.deepEqual(
      files.map((file) => [file.scope, file.name, file.size > 0]),
      [
        ["memory", undefined, true],
        ["notepad", undefined, false],
        ["topic", "bound", true],
      ],
    );
    assert.equal(files[2]?.title, "Upper bound");

    await handlers["memory/write"]({ ...target, text: "gamma is 0.3 (edited)" });
    const read = await handlers["memory/read"](target);
    assert.equal(read.text, "gamma is 0.3 (edited)\n");
    assert.equal(read.versions.length, 1);

    // Restoring brings back the first text, and the edit it replaces is itself kept.
    const [version] = read.versions;
    assert.ok(version);
    assert.equal(
      (await handlers["memory/restore"]({ ...target, version: version.id })).text,
      "gamma is 0.2\n",
    );
    assert.equal((await handlers["memory/read"](target)).versions.length, 2);
    await assert.rejects(
      async () => handlers["memory/restore"]({ ...target, version: "../../secret.md" }),
      /not a version/,
    );
  }));
