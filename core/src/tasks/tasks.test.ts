import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { Channel } from "../channel/engine.js";
import { rosterFromConfig } from "../channel/roster.js";
import { checkGraphReach, graphsFor, graphsOnTasks } from "../profiles/graphs.js";
import { codeword, type Question, taskStatus } from "../protocol.js";
import { commitAll, ensureGitignore, ensureRootCommit, openRepo, runGit } from "../research/git.js";
import { Trace } from "../trace.js";
import { callTaskTool, TASK_TOOLS } from "./mcp.js";
import { renderTaskContext, taskCodes } from "./refs.js";
import { renderOwnTasks, renderTask } from "./render.js";
import { findSimilar } from "./similar.js";
import { openTasks, TASKS_FILE, Tasks, type TasksFile } from "./store.js";

/** A store with a fake clock that counts up from 1. */
const forest = () => {
  let clock = 0;
  const saved: TasksFile[] = [];
  const tasks = new Tasks(
    { tasks: [], proposals: [], dismissed: [], imported: [] },
    (file) => void saved.push(file),
    () => ++clock,
  );
  return { tasks, saved };
};

const codes = (tasks: Tasks) => tasks.state().tasks.map((task) => task.code);

test("any kind nests under any kind, and a project holds many roots", async () => {
  const { tasks } = forest();
  const goal = await tasks.create({ kind: "goal", text: "Ship the first release" });
  const question = await tasks.create({
    kind: "question",
    text: "Does damping shape the envelope?",
    parent: goal.code,
  });
  const goal2 = await tasks.create({ kind: "goal", text: "Reach 95% accuracy", parent: question.code });
  await tasks.create({ kind: "goal", text: "Write the paper" });
  assert.deepEqual(
    tasks.state().tasks.map((task) => [task.code, task.kind, task.parent]),
    [
      ["first", "goal", undefined],
      ["damping", "question", "first"],
      ["accuracy", "goal", "damping"],
      ["paper", "goal", undefined],
    ],
  );
  assert.equal(goal2.parent, "damping");
});

test("a task without a codeword gets one from its sentence: the subject, then two words on a clash", async () => {
  const { tasks } = forest();
  await tasks.create({ kind: "goal", text: "Understand how damping shapes the episode motion" });
  await tasks.create({ kind: "question", text: "How does gamma change the decay rate?" });
  await tasks.create({ kind: "goal", text: "Fit gamma from the simulated trace" });
  await tasks.create({ kind: "question", text: "Is it so?" });
  await tasks.create({ kind: "goal", text: "12345 67890 111111" });
  await tasks.create({ kind: "goal", text: "22222 33333 444444" });
  assert.deepEqual(codes(tasks), ["damping", "gamma", "gamma-simulated", "so", "task2", "task3"]);
});

test("a person names the codeword: one word or two, stored in lowercase, unique in the forest", async () => {
  const { tasks } = forest();
  const goal = await tasks.create({ kind: "goal", text: "Ship the first release", code: "Release" });
  assert.equal(goal.code, "release");
  assert.equal(codeword(goal.code), "Release");
  assert.equal(
    (await tasks.create({ kind: "goal", text: "Fit gamma to the trace", code: "$Gamma-Fit" })).code,
    "gamma-fit",
  );
  assert.equal(codeword("gamma-fit"), "Gamma-Fit");
  for (const code of ["fit the gamma", "a-b-c", "9lives", "gamma_fit", "x".repeat(40)])
    await assert.rejects(tasks.create({ kind: "goal", text: "Write the paper", code }), /is not a codeword/);
  await assert.rejects(
    tasks.create({ kind: "goal", text: "Ship it once more", code: "RELEASE" }),
    /^Error: Release is taken\. Pick another codeword\.$/,
  );
});

test("a person sets a Task's limit and clears it, and no agent tool can set one", async () => {
  const { tasks } = forest();
  const goal = await tasks.create({ kind: "goal", text: "Ship the first release", code: "release" });
  assert.deepEqual((await tasks.update({ code: goal.code, limit: { tokens: 1_000, usd: 5 } })).limit, {
    tokens: 1_000,
    usd: 5,
  });
  assert.equal((await tasks.update({ code: goal.code, limit: null })).limit, undefined);
  for (const limit of [{ tokens: 0 }, { usd: -1 }, { days: Number.NaN }, { tokens: "lots" as never }])
    await assert.rejects(tasks.update({ code: goal.code, limit }), /limit is a positive number/);
  // Only a person sets it: none of the tools an agent has takes one.
  for (const tool of TASK_TOOLS) assert.ok(!JSON.stringify(tool.inputSchema).includes("limit"), tool.name);
});

test("a rename moves the tasks below along, and a taken or malformed codeword is refused", async () => {
  const { tasks } = forest();
  const goal = await tasks.create({ kind: "goal", text: "Ship the first release" });
  const child = await tasks.create({ kind: "goal", text: "Write the notes for it", parent: goal.code });
  const renamed = await tasks.update({ code: goal.code, rename: "Release" });
  assert.equal(renamed.code, "release");
  assert.equal(tasks.get(child.code)?.parent, "release");
  assert.equal(tasks.get("first"), undefined);
  // The same codeword, or none, changes nothing.
  assert.equal((await tasks.update({ code: "release", rename: "release", metric: "days" })).code, "release");
  assert.equal((await tasks.update({ code: "release", rename: " " })).code, "release");
  await assert.rejects(tasks.update({ code: "release", rename: child.code }), /^Error: Notes is taken/);
  await assert.rejects(tasks.update({ code: "release", rename: "two words" }), /is not a codeword/);
});

test("a code stays when the text changes, and stays taken once the task is complete", async () => {
  const { tasks } = forest();
  const goal = await tasks.create({ kind: "goal", text: "Ship the first release" });
  const edited = await tasks.update({ code: goal.code, text: "Ship a better release" });
  assert.equal(edited.code, "first");
  assert.equal(edited.text, "Ship a better release");
  await tasks.complete({ code: goal.code });
  const next = await tasks.create({ kind: "goal", text: "Ship the first release again" });
  assert.equal(next.code, "first-release");
});

test("text is one plain sentence, and the kind decides the ending", async () => {
  const { tasks } = forest();
  const reject = (kind: "goal" | "question", text: string) => tasks.create({ kind, text });
  await assert.rejects(reject("goal", "- fix the login bug"), /no list and no code/);
  await assert.rejects(reject("goal", "1. fix the login bug"), /no list and no code/);
  await assert.rejects(reject("goal", "[ ] fix the login bug"), /no list and no code/);
  await assert.rejects(reject("goal", "Rename `foo` to bar everywhere"), /no list and no code/);
  await assert.rejects(reject("goal", "First thing\nSecond thing"), /one line/);
  await assert.rejects(reject("goal", "x".repeat(281)), /at most 280 characters/);
  await assert.rejects(reject("question", "Explain the loss function"), /A question ends with \?/);
  await assert.rejects(reject("goal", "Is the loss right?"), /does not end with \?/);
  await assert.rejects(reject("goal", "Short"), /needs a few words/);
});

test("a metric is one line of at most 120 characters, and an empty one removes it", async () => {
  const { tasks } = forest();
  const goal = await tasks.create({ kind: "goal", text: "Reach 95% accuracy", metric: " top-1 accuracy " });
  assert.equal(goal.metric, "top-1 accuracy");
  await assert.rejects(tasks.update({ code: goal.code, metric: "x".repeat(121) }), /at most 120 characters/);
  assert.equal((await tasks.update({ code: goal.code, metric: "" })).metric, undefined);
});

test("a parent must exist and be open, and tasks stop at 6 levels", async () => {
  const { tasks } = forest();
  await assert.rejects(
    tasks.create({ kind: "goal", text: "Ship the first release", parent: "nope" }),
    /No task nope/,
  );
  let parent: string | undefined;
  for (const word of ["alpha", "bravo", "charlie", "delta", "echo", "foxtrot"])
    parent = (await tasks.create({ kind: "goal", text: `Plan the ${word} step`, parent })).code;
  await assert.rejects(
    tasks.create({ kind: "goal", text: "Plan the golf step", parent }),
    /at most 6 levels deep/,
  );
  await tasks.complete({ code: "foxtrot" });
  await assert.rejects(
    tasks.create({ kind: "goal", text: "Plan the hotel step", parent: "foxtrot" }),
    /is complete/,
  );
});

test("status is active while an agent on the task works, idle otherwise, complete once completed", () => {
  const task = { agents: ["Theory"], completedAt: undefined };
  assert.equal(taskStatus(task, []), "idle");
  assert.equal(taskStatus(task, ["Numerics"]), "idle");
  assert.equal(taskStatus(task, ["Numerics", "Theory"]), "active");
  assert.equal(taskStatus({ agents: [], completedAt: undefined }, ["Theory"]), "idle");
  assert.equal(taskStatus({ agents: ["Theory"], completedAt: 5 }, ["Theory"]), "complete");
});

test("completing a parent refuses while tasks below are open, and names them", async () => {
  const { tasks } = forest();
  const top = await tasks.create({ kind: "goal", text: "Ship the first release" });
  const docs = await tasks.create({ kind: "goal", text: "Make the docs complete", parent: top.code });
  await tasks.create({ kind: "goal", text: "Launch the website", parent: top.code });
  await tasks.create({ kind: "question", text: "Is the guide clear?", parent: docs.code });
  await assert.rejects(
    tasks.complete({ code: top.code }),
    /First still has 3 open tasks below it: Docs, Guide, Website/,
  );
  assert.equal(tasks.get(top.code)?.completedAt, undefined);
});

test("cascade completes the open tasks below and leaves finished ones untouched", async () => {
  const { tasks } = forest();
  const top = await tasks.create({ kind: "goal", text: "Ship the first release" });
  const docs = await tasks.create({ kind: "goal", text: "Make the docs complete", parent: top.code });
  await tasks.create({ kind: "goal", text: "Launch the website", parent: top.code });
  await tasks.complete({ code: docs.code, outcome: "Docs are done" });
  const docsDoneAt = tasks.get(docs.code)?.completedAt;
  const done = await tasks.complete({ code: top.code, outcome: "Released as 0.1", cascade: true });
  assert.equal(done.outcome, "Released as 0.1");
  const [, docsAfter, siteAfter] = tasks.state().tasks;
  assert.equal(docsAfter?.completedAt, docsDoneAt);
  assert.equal(docsAfter?.outcome, "Docs are done");
  assert.equal(siteAfter?.outcome, "Completed with First");
  assert.ok(siteAfter?.completedAt);
  await assert.rejects(tasks.complete({ code: top.code }), /already complete/);
});

test("a complete task reopens only once its parent is open, and loses its outcome", async () => {
  const { tasks } = forest();
  const top = await tasks.create({ kind: "goal", text: "Ship the first release" });
  const docs = await tasks.create({ kind: "goal", text: "Make the docs complete", parent: top.code });
  await tasks.complete({ code: top.code, outcome: "Released", cascade: true });
  await assert.rejects(tasks.reopen(docs.code), /Reopen First first/);
  await tasks.reopen(top.code);
  const reopened = await tasks.reopen(docs.code);
  assert.equal(reopened.completedAt, undefined);
  assert.equal(reopened.outcome, undefined);
  assert.equal(tasks.get(top.code)?.outcome, undefined);
  await assert.rejects(tasks.reopen(docs.code), /is not complete/);
});

test("only a task with nothing below it can be deleted", async () => {
  const { tasks } = forest();
  const top = await tasks.create({ kind: "goal", text: "Ship the first release" });
  const docs = await tasks.create({ kind: "goal", text: "Make the docs complete", parent: top.code });
  await assert.rejects(tasks.remove(top.code), /has tasks below it/);
  assert.equal(await tasks.remove(docs.code), null);
  await tasks.remove(top.code);
  assert.deepEqual(tasks.state().tasks, []);
});

test("a report puts the agent on the task, once, and a task that is complete takes none", async () => {
  const { tasks } = forest();
  const goal = await tasks.create({ kind: "goal", text: "Reach 95% accuracy" });
  await tasks.report({ code: goal.code, text: "Tried a wider net.", agent: "Theory" });
  const after = await tasks.report({ code: goal.code, text: "It reached 91%.", agent: "Theory" });
  await tasks.report({ code: goal.code, text: "Added a note." });
  assert.deepEqual(after.agents, ["Theory"]);
  assert.deepEqual(
    tasks.get(goal.code)?.reports.map(({ at, agent, text }) => ({ at, agent, text })),
    [
      { at: 2, agent: "Theory", text: "Tried a wider net." },
      { at: 3, agent: "Theory", text: "It reached 91%." },
      { at: 4, agent: undefined, text: "Added a note." },
    ],
  );
  await assert.rejects(tasks.report({ code: goal.code, text: "x".repeat(301) }), /at most 300 characters/);
  await assert.rejects(tasks.report({ code: goal.code, text: "one\ntwo" }), /one line/);
  await tasks.complete({ code: goal.code });
  await assert.rejects(tasks.report({ code: goal.code, text: "More news." }), /is complete/);
});

test("every change is saved as the whole state", async () => {
  const { tasks, saved } = forest();
  await tasks.create({ kind: "goal", text: "Ship the first release" });
  await tasks.update({ code: "first", metric: "time to install" });
  assert.equal(saved.length, 2);
  assert.equal(saved[1]?.tasks[0]?.metric, "time to install");
});

test("the first Tasks list is read once: each task becomes a goal that keeps its code, reports, and agents", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "lilac-tasks-"));
  await mkdir(path.join(root, ".lilac"), { recursive: true });
  const step = { status: "working", activity: "Wiring the callback", agent: "Theory" };
  const first = [
    {
      code: "login",
      status: "working",
      activity: "Wiring the callback",
      agents: ["Theory"],
      createdAt: 5,
      history: [
        { at: 5, status: "todo", activity: "" },
        { at: 6, ...step },
        { at: 7, ...step },
      ],
    },
    {
      code: "code-refactor",
      status: "done",
      activity: "",
      agents: [],
      createdAt: 8,
      archivedAt: 9,
      history: [],
    },
  ];
  await writeFile(path.join(root, TASKS_FILE), JSON.stringify(first));
  const tasks = await openTasks(root, () => {});
  assert.deepEqual(tasks.state().tasks, [
    {
      code: "login",
      kind: "goal",
      text: "Login",
      agents: ["Theory"],
      createdAt: 5,
      reports: [{ at: 6, agent: "Theory", text: "Wiring the callback" }],
    },
    {
      code: "code-refactor",
      kind: "goal",
      text: "Code refactor",
      agents: [],
      createdAt: 8,
      reports: [],
      completedAt: 9,
    },
  ]);
  // The next change saves today's shape.
  await tasks.report({ code: "login", text: "The callback works." });
  assert.equal(JSON.parse(await readFile(path.join(root, TASKS_FILE), "utf8")).tasks.length, 2);
});

test("a draft file is read once: `items` become tasks, and a code made from the whole sentence becomes a codeword", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "lilac-tasks-"));
  const item = { agents: [], createdAt: 1, reports: [] };
  const draft = {
    items: [
      {
        ...item,
        code: "understand-how-damping",
        kind: "goal",
        text: "Understand how damping shapes the motion",
      },
      {
        ...item,
        code: "gamma",
        kind: "question",
        text: "How does gamma change the decay?",
        parent: "understand-how-damping",
      },
      {
        ...item,
        code: "fit-gamma-simulated",
        kind: "goal",
        text: "Fit gamma from the simulated trace",
        parent: "gamma",
      },
      { ...item, code: "does-step-size-matter", kind: "question", text: "Does the step size matter?" },
    ],
    // A draft proposal had no codeword, and named tasks by their old codes.
    proposals: [
      {
        id: "p1",
        by: "Theory",
        at: 1,
        type: "new",
        kind: "question",
        text: "Does gamma drift with the step size?",
        parent: "fit-gamma-simulated",
      },
      { id: "p2", by: "Theory", at: 2, type: "done", code: "fit-gamma-simulated", outcome: "Fitted." },
    ],
  };
  await mkdir(path.join(root, ".lilac"), { recursive: true });
  await writeFile(path.join(root, ".lilac", "intents.json"), JSON.stringify(draft));
  const tasks = await openTasks(root, () => {});
  assert.deepEqual(
    tasks.state().tasks.map((task) => [task.code, task.parent, task.research]),
    [
      ["damping", undefined, undefined],
      // A draft question shared its code with its research branch, and keeps that branch.
      ["gamma", "damping", "gamma"],
      ["gamma-simulated", "gamma", undefined],
      ["step", undefined, "does-step-size-matter"],
    ],
  );
  assert.deepEqual(
    tasks.state().proposals.map((proposal) => [proposal.code, proposal.type === "new" && proposal.parent]),
    [
      ["gamma-drift", "gamma-simulated"],
      ["gamma-simulated", false],
    ],
  );
});

test("tasks survive a restart, and a torn file is an empty forest", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "lilac-tasks-"));
  const first = await openTasks(root, () => {});
  await first.create({ kind: "question", text: "Does damping shape the envelope?" });
  assert.match(await readFile(path.join(root, TASKS_FILE), "utf8"), /damping/);
  const second = await openTasks(root, () => {});
  assert.equal(second.get("damping")?.text, "Does damping shape the envelope?");

  await writeFile(path.join(root, TASKS_FILE), '{ "tasks": [');
  assert.deepEqual((await openTasks(root, () => {})).state(), { tasks: [], proposals: [] });
});

test("$code references are found anywhere in text, once each, in any case", () => {
  assert.deepEqual(taskCodes("fix $login then $Code-Refactor, and $LOGIN again"), ["login", "code-refactor"]);
  assert.deepEqual(taskCodes("see $accuracy-2 now"), ["accuracy-2"]);
  assert.deepEqual(taskCodes("costs $5, a$b and $$login"), []);
});

test("task context names the status, agents, metric, sentence, and latest report", async () => {
  const { tasks } = forest();
  const goal = await tasks.create({
    kind: "goal",
    text: "Reach 95% accuracy on the benchmark",
    metric: "top-1 accuracy",
  });
  await tasks.report({ code: goal.code, text: "Tried a wider net.", agent: "Theory" });
  const task = tasks.get(goal.code);
  assert.ok(task);
  assert.equal(
    renderTaskContext([task], []),
    "Tasks referenced with $ in these messages:\n- $Accuracy (goal, idle; agents: Theory; optimize: top-1 accuracy): Reach 95% accuracy on the benchmark Latest: Tried a wider net.",
  );
  assert.match(renderTaskContext([task], ["Theory"]), /\(goal, active; agents: Theory/);
  assert.equal(renderTaskContext([], []), "");
});

test("the agent tools forward to the core and link the calling member", async () => {
  const calls: Array<[string, unknown]> = [];
  const call = async (method: string, params: unknown) => {
    calls.push([method, params]);
    return { text: "the tree" };
  };
  assert.equal(await callTaskTool("list_tasks", {}, call, "Lead"), "the tree");
  await callTaskTool("list_tasks", { code: "$Login", archive: true }, call);
  await callTaskTool("report_progress", { code: "$login", text: "It works." }, call, "Lead");
  await callTaskTool(
    "propose_task",
    { kind: "goal", code: " $Accuracy ", text: "Reach 95% accuracy", parent: " $login " },
    call,
    "Lead",
  );
  await callTaskTool(
    "propose_task",
    { kind: "question", code: "stability", text: "Is it stable?" },
    call,
    "Lead",
  );
  await callTaskTool("propose_done", { code: "$login", outcome: "It works." }, call, "Lead");
  assert.deepEqual(calls, [
    ["tasks/read", { code: undefined, archive: false, agent: "Lead" }],
    ["tasks/read", { code: "login", archive: true, agent: undefined }],
    ["tasks/report", { code: "login", text: "It works.", agent: "Lead" }],
    [
      "tasks/propose",
      {
        type: "new",
        kind: "goal",
        code: " $Accuracy ",
        text: "Reach 95% accuracy",
        parent: "login",
        metric: undefined,
        by: "Lead",
      },
    ],
    [
      "tasks/propose",
      {
        type: "new",
        kind: "question",
        code: "stability",
        text: "Is it stable?",
        parent: undefined,
        metric: undefined,
        by: "Lead",
      },
    ],
    ["tasks/propose", { type: "done", code: "login", outcome: "It works.", by: "Lead" }],
  ]);
  await assert.rejects(
    callTaskTool("propose_task", { kind: "task", text: "Do it now" }, call, "Lead"),
    /goal or question/,
  );
  await assert.rejects(
    callTaskTool("propose_done", { code: "login", outcome: "x" }, call),
    /only for channel members/,
  );
  await assert.rejects(callTaskTool("report_progress", { text: "It works." }, call), /Need a code/);
  assert.equal(await callTaskTool("ask_agent", {}, call), undefined);
});

test("every agent that reads a message with $code is given that task's details", async () => {
  const { tasks } = forest();
  await tasks.create({ kind: "goal", text: "Reach 95% accuracy" });
  const prompts: string[] = [];
  const channel = new Channel({
    roster: rosterFromConfig({}),
    trace: new Trace(),
    readSummary: async () => "",
    taskContext: (wanted) =>
      renderTaskContext(
        wanted.flatMap((code) => tasks.get(code) ?? []),
        [],
      ),
    cwd: async () => "/project",
    run: async (turn) => {
      prompts.push(turn.prompt);
      return "";
    },
    emit: () => {},
    now: () => 0,
  });
  channel.send("@Theory check $accuracy and $unknown");
  await channel.settled();
  assert.match(prompts[0] ?? "", /\$Accuracy \(goal, idle\): Reach 95% accuracy/);
  assert.doesNotMatch(prompts[0] ?? "", /\$unknown \(/);
});

test("a member is told which tasks it is on at its first turn, and again only when that changes", async () => {
  const { tasks } = forest();
  const goal = await tasks.create({ kind: "goal", text: "Reach 95% accuracy" });
  await tasks.create({ kind: "goal", text: "Write the paper" });
  const prompts: string[] = [];
  const channel = new Channel({
    roster: rosterFromConfig({}),
    trace: new Trace(),
    readSummary: async () => "",
    ownTasks: (member) => renderOwnTasks(tasks.state().tasks, member),
    cwd: async () => "/project",
    run: async (turn) => {
      prompts.push(turn.prompt);
      return "";
    },
    emit: () => {},
    now: () => 0,
  });
  const turn = async (text: string) => {
    channel.send(`@Theory ${text}`);
    await channel.settled();
    return prompts.at(-1) ?? "";
  };
  // Nothing yet: the first turn has no block.
  assert.doesNotMatch(await turn("hello"), /You are on these tasks/);
  await tasks.assign({ code: goal.code, agent: "Theory" }, ["Theory"]);
  const block = "You are on these tasks:\n- Accuracy [goal, active, agents: Theory] Reach 95% accuracy";
  assert.ok((await turn("again")).includes(block));
  // Unchanged: not repeated.
  assert.doesNotMatch(await turn("third"), /You are on these tasks/);
  await tasks.report({ code: goal.code, text: "Tried a wider net.", agent: "Theory" });
  assert.match(await turn("fourth"), /Reach 95% accuracy Latest: Tried a wider net\./);
  // A member on nothing gets no block.
  channel.send("@Numerics hello");
  await channel.settled();
  assert.doesNotMatch(prompts.at(-1) ?? "", /You are on these tasks/);
});

test("tasks.json is tracked by lilac's commits, not hidden as working memory", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "lilac-tasks-git-"));
  const repo = await openRepo(dir);
  await ensureGitignore(repo);
  await ensureRootCommit(repo, "init");
  const tasks = await openTasks(dir, () => {});
  await tasks.create({ kind: "goal", text: "Ship the first release" });
  assert.equal(await runGit(repo, ["check-ignore", TASKS_FILE]).catch(() => "tracked"), "tracked");
  assert.ok(await commitAll(repo, "Turn: work"));
  assert.match(await runGit(repo, ["ls-files", TASKS_FILE]), /tasks\.json/);
});

test("a near-copy shares most of its words with an existing text", () => {
  const existing = { text: "How does damping shape the oscillator envelope?" };
  assert.equal(findSimilar("How does damping change the oscillator envelope?", [existing]), existing);
  assert.equal(findSimilar("Does frequency move the peaks?", [existing]), undefined);
});

/** A store with a goal `root` and three levels: root > middle > leaf. */
const nested = async () => {
  const { tasks } = forest();
  const root = await tasks.create({ kind: "goal", text: "Ship the first release" });
  const middle = await tasks.create({ kind: "goal", text: "Make the docs complete", parent: root.code });
  const leaf = await tasks.create({ kind: "goal", text: "Write the install guide", parent: middle.code });
  return { tasks, root, middle, leaf };
};

const proposed = (tasks: Tasks) => tasks.state().proposals.map((proposal) => proposal.id);

test("a proposal waits as a proposal: it is no task until a person accepts", async () => {
  const { tasks } = forest();
  const result = await tasks.propose({
    type: "new",
    kind: "goal",
    code: "Top1",
    text: "Reach 95% accuracy",
    metric: "top-1",
    by: "Theory",
  });
  assert.equal(result.note, "Waiting for a person to accept it.");
  assert.match(result.id, /^[0-9a-f]{8}$/);
  assert.deepEqual(tasks.state().tasks, []);
  assert.deepEqual(tasks.state().proposals, [
    {
      id: result.id,
      by: "Theory",
      at: 1,
      type: "new",
      kind: "goal",
      code: "top1",
      text: "Reach 95% accuracy",
      metric: "top-1",
    },
  ]);
});

test("a proposal holds its codeword: no task or other proposal may take it, and a rename follows it", async () => {
  const { tasks, root, leaf } = await nested();
  const propose = (code: string | undefined, text: string) =>
    tasks.propose({ type: "new", kind: "goal", code, text, parent: root.code, by: "Theory" });
  await assert.rejects(propose("Docs", "Record a demo video"), /^Error: Docs is taken/);
  await assert.rejects(propose("two words", "Record a demo video"), /is not a codeword/);
  await propose("Demo", "Record a demo video");
  await assert.rejects(propose("demo", "Publish the changelog"), /^Error: Demo is taken/);
  await assert.rejects(
    tasks.create({ kind: "goal", text: "Plan the demo day", code: "demo" }),
    /Demo is taken/,
  );
  // Without a codeword, one is made from the sentence.
  await propose(undefined, "Publish the changelog");
  await tasks.propose({ type: "done", code: leaf.code, outcome: "The guide is written.", by: "Numerics" });
  await tasks.update({ code: root.code, rename: "Launch" });
  await tasks.update({ code: leaf.code, rename: "Guide" });
  assert.deepEqual(
    tasks.state().proposals.map((proposal) => [proposal.code, proposal.type === "new" && proposal.parent]),
    [
      ["demo", "launch"],
      ["changelog", "launch"],
      ["guide", false],
    ],
  );
});

const REPORT = [
  "## Answer",
  "Raising gamma shrinks the envelope and barely moves the frequency.",
  "## What we found",
  "- The envelope follows exp(-gamma t / 2) (finding:envelope-follows-exp).",
  "## How we tested it",
  "A fit of the peaks in oscillator.py for five values of gamma.",
  "## Sources",
  "- oscillator.py",
].join("\n");

test("a question's output is a research report: only a question takes one, and writing again replaces it", async () => {
  const { tasks } = forest();
  const goal = await tasks.create({ kind: "goal", text: "Fit gamma from the trace" });
  const question = await tasks.create({ kind: "question", text: "How does gamma change the decay?" });
  await assert.rejects(
    tasks.writeReport({ code: goal.code, text: REPORT, agent: "Theory" }),
    /Gamma is a goal\. Only a question has a research report\./,
  );
  const written = await tasks.writeReport({ code: question.code, text: `\n${REPORT}\n`, agent: "Theory" });
  assert.deepEqual(written.researchReport, { at: 3, agent: "Theory", text: REPORT });
  // Writing puts the agent on the question, like a progress report does.
  assert.deepEqual(written.agents, ["Theory"]);
  const again = await tasks.writeReport({
    code: question.code,
    text: `${REPORT}\n## Open points\nStrong damping is untested.`,
    agent: "Numerics",
  });
  assert.equal(again.researchReport?.agent, "Numerics");
  assert.match(again.researchReport?.text ?? "", /Strong damping is untested\.$/);
  assert.deepEqual(again.agents, ["Theory", "Numerics"]);
  // The report stays on the task once it is complete, and a complete task takes no new one.
  await tasks.complete({ code: question.code, outcome: "Gamma sets the decay." });
  assert.equal(tasks.get(question.code)?.researchReport?.agent, "Numerics");
  await assert.rejects(tasks.writeReport({ code: question.code, text: REPORT }), /is complete/);
});

test("a report has its sections in order and none of them empty", async () => {
  const { tasks } = forest();
  const { code } = await tasks.create({ kind: "question", text: "How does gamma change the decay?" });
  const write = (text: string) => tasks.writeReport({ code, text, agent: "Theory" });
  const sections =
    /A report has these sections in this order, each as a "## " heading: Answer, What we found, How we tested it, Sources\./;
  await assert.rejects(write("Gamma shrinks the envelope."), sections);
  await assert.rejects(write(REPORT.replace("## Sources\n- oscillator.py", "")), sections);
  // Findings come first: the answer may not follow the method.
  const swapped = REPORT.replace("## Answer", "## X")
    .replace("## How we tested it", "## Answer")
    .replace("## X", "## How we tested it");
  await assert.rejects(write(swapped), sections);
  await assert.rejects(write(REPORT.replace("- oscillator.py", " ")), /The section "Sources" is empty/);
  await assert.rejects(write(`${REPORT}\n${"x".repeat(20_000)}`), /at most 20000 characters/);
});

test("an agent proposes a question done only once it has a report, and a person may still complete it", async () => {
  const { tasks } = forest();
  const { code } = await tasks.create({ kind: "question", text: "How does gamma change the decay?" });
  const done = () => tasks.propose({ type: "done", code, outcome: "Gamma sets the decay.", by: "Theory" });
  await assert.rejects(
    done(),
    /Gamma is a question, and its answer is a research report\. Write it with write_report first\./,
  );
  await tasks.writeReport({ code, text: REPORT, agent: "Theory" });
  await done();
  // A person is not held to it.
  const other = await tasks.create({ kind: "question", text: "Does the frequency shift stay small?" });
  assert.ok((await tasks.complete({ code: other.code })).completedAt);
});

test("write_report forwards the report and answers with a short note, not the report again", async () => {
  const calls: Array<[string, unknown]> = [];
  const call = async (method: string, params: unknown) => {
    calls.push([method, params]);
    return { text: "saved" };
  };
  const note = await callTaskTool("write_report", { code: "$Gamma", text: REPORT }, call, "Theory");
  assert.deepEqual(calls, [["tasks/writeReport", { code: "gamma", text: REPORT, agent: "Theory" }]]);
  assert.equal(note, "The report is saved on the task. A person reads it from the Tasks table.");
});

test("an agent's text is at most 200 characters and follows the same plain-sentence rules", async () => {
  const { tasks } = forest();
  const propose = (kind: "goal" | "question", text: string) =>
    tasks.propose({ type: "new", kind, text, by: "Theory" });
  await assert.rejects(propose("goal", `Reach ${"x".repeat(200)}`), /at most 200 characters/);
  await assert.rejects(propose("goal", "- fix the login bug"), /no list and no code/);
  await assert.rejects(propose("question", "Explain the loss function"), /A question ends with \?/);
  await propose("goal", `Reach ${"x".repeat(193)}`);
  await assert.rejects(
    tasks.propose({ type: "new", kind: "goal", text: "Reach 95% accuracy", parent: "nope", by: "Theory" }),
    /No task nope/,
  );
});

test("agents add tasks at most 3 levels deep", async () => {
  const { tasks, middle, leaf } = await nested();
  await tasks.propose({
    type: "new",
    kind: "goal",
    text: "Proofread the guide",
    parent: middle.code,
    by: "Theory",
  });
  await assert.rejects(
    tasks.propose({ type: "new", kind: "goal", text: "Add screenshots", parent: leaf.code, by: "Theory" }),
    /Agents add tasks at most 3 levels deep/,
  );
  // A person is held only to 6 levels.
  assert.equal(
    (await tasks.create({ kind: "goal", text: "Add screenshots", parent: leaf.code })).parent,
    leaf.code,
  );
});

test("a parent takes at most 5 open tasks below it, counting proposals waiting for it", async () => {
  const { tasks, root } = await nested();
  const below = ["oscillator spectrum", "solver stability", "damping literature"];
  const [spectrum] = await Promise.all(
    below.map((topic) => tasks.create({ kind: "goal", text: `Study ${topic}`, parent: root.code })),
  );
  const propose = (topic: string, by: string) =>
    tasks.propose({ type: "new", kind: "goal", text: `Study ${topic}`, parent: root.code, by });
  // The root already has the middle task, so 4 are open. One proposal makes 5.
  await propose("runtime scaling", "Theory");
  await assert.rejects(propose("memory footprint", "Numerics"), /First already has 5 open tasks below it/);
  // A complete task below does not count.
  await tasks.complete({ code: spectrum?.code ?? "" });
  await propose("memory footprint", "Numerics");
});

test("3 proposals wait per agent and 8 in all", async () => {
  const { tasks } = forest();
  const topics = [
    "oscillator spectrum",
    "solver stability",
    "damping literature",
    "runtime scaling",
    "memory footprint",
    "grid resolution",
    "boundary conditions",
    "noise sensitivity",
    "initial phase",
  ];
  const propose = (by: string, at: number) =>
    tasks.propose({ type: "new", kind: "goal", text: `Study ${topics[at]}`, by });
  for (const at of [0, 1, 2]) await propose("Theory", at);
  await assert.rejects(propose("Theory", 3), /already have 3 proposals waiting/);
  for (const at of [3, 4, 5]) await propose("Numerics", at);
  await propose("Lead", 6);
  await propose("Lead", 7);
  await assert.rejects(propose("Other", 8), /Too many proposals are waiting/);
});

test("a near-copy of a task, a waiting proposal, or a dismissed one is refused", async () => {
  const { tasks } = forest();
  await tasks.create({ kind: "question", text: "How does damping shape the oscillator envelope?" });
  const propose = (text: string, by = "Theory") => tasks.propose({ type: "new", kind: "question", text, by });
  await assert.rejects(
    propose("How does damping change the oscillator envelope?"),
    /This is close to Damping: "How does damping shape the oscillator envelope\?"/,
  );
  const waiting = await propose("Does frequency move the spectral peaks?");
  await assert.rejects(
    propose("Does frequency shift the spectral peaks?", "Numerics"),
    /close to a waiting proposal/,
  );
  await tasks.dismiss(waiting.id);
  await assert.rejects(
    propose("Does frequency move the spectral peaks?", "Numerics"),
    /close to a dismissed proposal/,
  );
});

test("dismissing removes the proposal for good, and a done proposal may be filed again", async () => {
  const { tasks, leaf } = await nested();
  const done = await tasks.propose({
    type: "done",
    code: leaf.code,
    outcome: "The guide is written.",
    by: "Theory",
  });
  assert.equal(await tasks.dismiss(done.id), null);
  assert.deepEqual(tasks.state().proposals, []);
  await tasks.propose({ type: "done", code: leaf.code, outcome: "The guide is written.", by: "Theory" });
  await assert.rejects(tasks.dismiss("nope"), /No proposal nope/);
});

test("accepting a new proposal creates the task at its place and drops the proposal", async () => {
  const { tasks, middle } = await nested();
  const { id } = await tasks.propose({
    type: "new",
    kind: "question",
    code: "Clarity",
    text: "Is the guide clear?",
    parent: middle.code,
    by: "Theory",
  });
  const task = await tasks.accept({ id });
  assert.deepEqual([task.code, task.kind, task.parent, task.agents], ["clarity", "question", "docs", []]);
  assert.deepEqual(tasks.state().proposals, []);
  assert.equal(tasks.get("clarity")?.text, "Is the guide clear?");
});

test("accepting a new proposal whose parent was completed fails and keeps the proposal", async () => {
  const { tasks, middle } = await nested();
  const { id } = await tasks.propose({
    type: "new",
    kind: "goal",
    text: "Add some screenshots",
    parent: middle.code,
    by: "Theory",
  });
  await tasks.complete({ code: middle.code, cascade: true });
  await assert.rejects(tasks.accept({ id }), /Docs is complete. Reopen it first./);
  assert.deepEqual(proposed(tasks), [id]);
});

test("accepting a done proposal completes the task with the agent's outcome, or the person's own", async () => {
  const { tasks, leaf, middle } = await nested();
  const first = await tasks.propose({
    type: "done",
    code: leaf.code,
    outcome: "The guide is written.",
    by: "Theory",
  });
  const done = await tasks.accept({ id: first.id });
  assert.equal(done.outcome, "The guide is written.");
  assert.ok(done.completedAt);
  assert.deepEqual(tasks.state().proposals, []);
  const second = await tasks.propose({
    type: "done",
    code: middle.code,
    outcome: "Docs are finished.",
    by: "Theory",
  });
  assert.equal(
    (await tasks.accept({ id: second.id, outcome: "Docs are good enough" })).outcome,
    "Docs are good enough",
  );
});

test("accepting a done proposal over open tasks needs the cascade, as complete does", async () => {
  const { tasks, root, middle, leaf } = await nested();
  const { id } = await tasks.propose({
    type: "done",
    code: root.code,
    outcome: "Released as 0.1",
    by: "Theory",
  });
  await assert.rejects(tasks.accept({ id }), /First still has 2 open tasks below it: Docs, Install/);
  assert.deepEqual(proposed(tasks), [id]);
  const done = await tasks.accept({ id, cascade: true });
  assert.equal(done.outcome, "Released as 0.1");
  assert.equal(tasks.get(middle.code)?.outcome, "Completed with First");
  assert.equal(tasks.get(leaf.code)?.outcome, "Completed with First");
  assert.deepEqual(tasks.state().proposals, []);
});

test("one done proposal waits per task, and completing the task drops it", async () => {
  const { tasks, root, leaf } = await nested();
  await tasks.propose({ type: "done", code: leaf.code, outcome: "The guide is written.", by: "Theory" });
  await assert.rejects(
    tasks.propose({ type: "done", code: leaf.code, outcome: "Written and reviewed.", by: "Numerics" }),
    /A proposal to complete Install is already waiting/,
  );
  await tasks.propose({ type: "done", code: root.code, outcome: "Released as 0.1", by: "Numerics" });
  // Completing the root with its tasks also closes the proposals about them.
  await tasks.complete({ code: root.code, cascade: true });
  assert.deepEqual(tasks.state().proposals, []);
  await assert.rejects(
    tasks.propose({ type: "done", code: leaf.code, outcome: "The guide is written.", by: "Theory" }),
    /is already complete/,
  );
});

test("deleting a task drops the proposals aimed at it", async () => {
  const { tasks } = forest();
  const lone = await tasks.create({ kind: "goal", text: "Write the paper" });
  await tasks.propose({ type: "done", code: lone.code, outcome: "The paper is written.", by: "Theory" });
  await tasks.propose({
    type: "new",
    kind: "goal",
    text: "Add some screenshots",
    parent: lone.code,
    by: "Theory",
  });
  await tasks.propose({ type: "new", kind: "goal", text: "Reach 95% accuracy", by: "Theory" });
  await tasks.remove(lone.code);
  assert.deepEqual(
    tasks.state().proposals.map((proposal) => proposal.type === "new" && proposal.text),
    ["Reach 95% accuracy"],
  );
});

test("a person puts agents on an open task and takes them off", async () => {
  const { tasks, leaf } = await nested();
  const members = ["Theory", "Numerics"];
  await tasks.assign({ code: leaf.code, agent: "Theory" }, members);
  const task = await tasks.assign({ code: leaf.code, agent: "Numerics" }, members);
  await tasks.assign({ code: leaf.code, agent: "Theory" }, members);
  assert.deepEqual(task.agents, ["Theory", "Numerics"]);
  // Only a channel member can be put on a task.
  await assert.rejects(tasks.assign({ code: leaf.code, agent: "Ghost" }, members), /^Error: No agent Ghost$/);
  assert.deepEqual(tasks.get(leaf.code)?.agents, ["Theory", "Numerics"]);
  assert.deepEqual((await tasks.unassign({ code: leaf.code, agent: "Theory" })).agents, ["Numerics"]);
  await tasks.complete({ code: leaf.code });
  await assert.rejects(
    tasks.assign({ code: leaf.code, agent: "Theory" }, members),
    /is complete. Reopen it first./,
  );
  // Taking an agent off works on a complete task too.
  assert.deepEqual((await tasks.unassign({ code: leaf.code, agent: "Numerics" })).agents, []);
});

test("proposals and dismissed texts survive a restart, and the dismissed ones stay private", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "lilac-tasks-"));
  const first = await openTasks(root, () => {});
  const keep = await first.propose({ type: "new", kind: "goal", text: "Reach 95% accuracy", by: "Theory" });
  const drop = await first.propose({ type: "new", kind: "goal", text: "Write the paper", by: "Theory" });
  await first.dismiss(drop.id);
  const seen: unknown[] = [];
  const second = await openTasks(root, (state) => seen.push(state));
  assert.deepEqual(proposed(second), [keep.id]);
  await assert.rejects(
    second.propose({ type: "new", kind: "goal", text: "Write the paper", by: "Theory" }),
    /dismissed/,
  );
  await second.dismiss(keep.id);
  assert.deepEqual(Object.keys(seen[0] as object), ["tasks", "proposals"]);
});

/** A research question as the research layer lists it. */
const researched = (id: string, extra: Partial<Question> = {}): Question => ({
  id,
  summary: `Summary of ${id}`,
  status: "open",
  branch: `q/${id}`,
  tasks: [],
  related: [],
  derived: [],
  ...extra,
});

test("research questions become question tasks that keep their sentence as written and their id as the work log", async () => {
  const { tasks, saved } = forest();
  // A sentence no person could add (no question mark, too short) arrives unchanged.
  await tasks.importQuestions([
    researched("damping", { summary: "Damping and the envelope" }),
    researched("peaks", { summary: "Does frequency move the peaks?" }),
  ]);
  assert.deepEqual(
    tasks.state().tasks.map((task) => [task.code, task.kind, task.text, task.research, task.agents]),
    [
      ["damping", "question", "Damping and the envelope", "damping", []],
      ["peaks", "question", "Does frequency move the peaks?", "peaks", []],
    ],
  );
  assert.deepEqual(saved.at(-1)?.imported, ["damping", "peaks"]);
  // A second call changes nothing, not even the file.
  const writes = saved.length;
  await tasks.importQuestions([researched("damping"), researched("peaks")]);
  assert.equal(saved.length, writes);
});

test("an id that is no codeword, or is taken, gives way to a codeword made from the summary", async () => {
  const { tasks } = forest();
  await tasks.create({ kind: "goal", code: "gamma", text: "Fit gamma from the trace" });
  await tasks.importQuestions([
    researched("how-does-damping-shape-the-envelope", {
      summary: "How does damping shape the envelope?",
      derived: ["gamma"],
    }),
    researched("gamma", { summary: "Does gamma drift with the step size?" }),
  ]);
  assert.deepEqual(
    tasks.state().tasks.map((task) => [task.code, task.research, task.parent]),
    [
      ["gamma", undefined, undefined],
      ["damping", "how-does-damping-shape-the-envelope", undefined],
      // The derived link follows the research id, not the codeword the goal holds.
      ["gamma-drift", "gamma", "damping"],
    ],
  );
});

test("an answered or abandoned question arrives complete with its outcome", async () => {
  const { tasks } = forest();
  await tasks.importQuestions([
    researched("done", { status: "answered" }),
    researched("dropped", { status: "abandoned" }),
    researched("live"),
  ]);
  assert.deepEqual(
    tasks.state().tasks.map((task) => [task.code, task.completedAt !== undefined, task.outcome]),
    [
      ["done", true, "Answered"],
      ["dropped", true, "Abandoned"],
      ["live", false, undefined],
    ],
  );
});

test("a derived question becomes a child of the one it came from", async () => {
  const { tasks } = forest();
  await tasks.importQuestions([
    researched("child-a"),
    researched("root", { derived: ["child-a", "child-b"] }),
    researched("child-b", { derived: ["grandchild"] }),
    researched("grandchild"),
  ]);
  assert.deepEqual(
    tasks.state().tasks.map((task) => [task.code, task.parent]),
    [
      ["child-a", "root"],
      ["root", undefined],
      ["child-b", "root"],
      ["grandchild", "child-b"],
    ],
  );
});

test("a derived link that would loop, or that points at a question with a parent, is left out", async () => {
  const { tasks } = forest();
  await tasks.importQuestions([
    researched("a", { derived: ["b", "a"] }),
    researched("b", { derived: ["a", "c"] }),
    researched("c"),
    researched("d", { derived: ["c"] }),
  ]);
  // a gets b, and b does not get a back. c goes under b, and d does not take it.
  assert.deepEqual(
    tasks.state().tasks.map((task) => [task.code, task.parent]),
    [
      ["a", undefined],
      ["b", "a"],
      ["c", "b"],
      ["d", undefined],
    ],
  );
});

test("a derived link leaves a task that already existed where a person put it", async () => {
  const { tasks } = forest();
  await tasks.importQuestions([researched("old")]);
  await tasks.importQuestions([researched("old"), researched("new", { derived: ["old"] })]);
  assert.equal(tasks.get("old")?.parent, undefined);
  // A later question can still hang under a task that was imported before.
  await tasks.importQuestions([researched("old", { derived: ["later"] }), researched("later")]);
  assert.equal(tasks.get("later")?.parent, "old");
});

test("a removed task does not come back, and a person's task with the same code is kept", async () => {
  const { tasks } = forest();
  await tasks.importQuestions([researched("gone")]);
  await tasks.remove("gone");
  await tasks.importQuestions([researched("gone")]);
  assert.deepEqual(codes(tasks), []);

  const mine = await tasks.create({ kind: "question", text: "Does frequency move the peaks?" });
  await tasks.importQuestions([researched(mine.code, { summary: "Another sentence entirely" })]);
  assert.deepEqual(
    tasks.state().tasks.map((task) => task.text),
    ["Does frequency move the peaks?"],
  );
  // That question is seen now, so removing the person's task does not bring the research one in.
  await tasks.remove(mine.code);
  await tasks.importQuestions([researched(mine.code)]);
  assert.deepEqual(codes(tasks), []);
});

test("imported questions and the list of imported ids survive a restart", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "lilac-tasks-"));
  const first = await openTasks(root, () => {});
  await first.importQuestions([researched("damping")]);
  await first.remove("damping");
  const second = await openTasks(root, () => {});
  await second.importQuestions([researched("damping"), researched("peaks")]);
  assert.deepEqual(codes(second), ["peaks"]);
});

test("a save asked for during exclusive work waits, so the work never overwrites it", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "lilac-tasks-"));
  const file = path.join(root, TASKS_FILE);
  const tasks = await openTasks(root, () => {});
  const task = await tasks.create({ kind: "goal", text: "Reach 95% accuracy" });
  let saving: Promise<unknown> | undefined;
  await tasks.exclusive(async () => {
    const held = await readFile(file, "utf8");
    saving = tasks.report({ code: task.code, text: "Tried a wider net.", agent: "Theory" });
    // Time enough for a save that did not wait to land.
    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.equal(await readFile(file, "utf8"), held);
    // What a branch switch does last: it puts back the bytes it held.
    await writeFile(file, held);
  });
  await saving;
  assert.match(await readFile(file, "utf8"), /Tried a wider net\./);
});

test("saves land in the order they were asked for, and a failed one does not stop the next", async () => {
  const written: number[] = [];
  let fail = true;
  const tasks = new Tasks({ tasks: [], proposals: [], dismissed: [], imported: [] }, async (file) => {
    // The first save is slow and fails. The second must still run, after it.
    if (fail) {
      fail = false;
      await new Promise((resolve) => setTimeout(resolve, 20));
      throw new Error("disk full");
    }
    written.push(file.tasks.length);
  });
  const first = tasks.create({ kind: "goal", text: "Reach 95% accuracy" });
  const second = tasks.create({ kind: "goal", text: "Ship the release notes" });
  await assert.rejects(first, /disk full/);
  await second;
  assert.deepEqual(written, [2]);
});

const brief = (patch: Partial<Record<string, string>> = {}) =>
  [
    ["Goal", "Find out whether a phase-blind loss trains a true unitary."],
    ["Done looks like", "A report that says yes or no, with the runs behind it."],
    ["Out of scope", "Other loss functions."],
    ["Known so far", "Nothing yet."],
    ["Watch for", "Scores that hide a phase gap."],
  ]
    .map(([part, body = ""]) => `## ${part}\n${patch[part] ?? body}`)
    .join("\n\n");

test("a brief has its five parts in order, none empty, and fits 4,000 characters", async () => {
  const { tasks } = forest();
  const { code } = await tasks.create({ kind: "question", text: "Does a phase-blind loss train a unitary?" });
  const write = (text: string) => tasks.writeBrief({ code, text, why: "First draft", agent: "Lead" });
  const parts =
    /A brief has these parts in this order, each as a "## " heading: Goal, Done looks like, Out of scope, Known so far, Watch for\./;
  await assert.rejects(write("Find out if it trains."), parts);
  await assert.rejects(write(brief().replace("## Watch for\nScores that hide a phase gap.", "")), parts);
  await assert.rejects(write(brief().replace("## Out of scope", "## Extra")), parts);
  await assert.rejects(write(brief({ "Out of scope": " " })), /The part "Out of scope" is empty/);
  await assert.rejects(write(brief({ "Known so far": "x".repeat(4_000) })), /at most 4000 characters/);
  await assert.rejects(tasks.writeBrief({ code, text: brief(), agent: "Lead" }), /The reason is empty/);
});

test("an agent's first brief waits for a person, and accepting it saves the brief and a log line", async () => {
  const { tasks } = forest();
  const { code } = await tasks.create({ kind: "question", text: "Does a phase-blind loss train a unitary?" });
  const waiting = await tasks.writeBrief({
    code,
    text: `\n${brief()}\n`,
    why: "From the interview",
    agent: "Lead",
  });
  assert.equal(waiting.brief, undefined);
  assert.deepEqual(waiting.briefProposal, { at: 2, by: "Lead", text: brief(), why: "From the interview" });
  assert.deepEqual(waiting.agents, ["Lead"]);
  const accepted = await tasks.acceptBrief({ code });
  assert.deepEqual(accepted.brief, { at: 3, by: "Lead", text: brief() });
  assert.equal(accepted.briefProposal, undefined);
  assert.deepEqual(accepted.briefChanges, [{ at: 3, by: "Lead", why: "From the interview" }]);
  await assert.rejects(tasks.acceptBrief({ code }), /No brief is waiting on /);
});

test("an agent's change to Goal waits, its change to Known so far lands at once, and the accepted text stays in force", async () => {
  const { tasks } = forest();
  const { code } = await tasks.create({
    kind: "question",
    text: "Does a phase-blind loss train a unitary?",
    brief: brief(),
  });
  const known = brief({ "Known so far": "Power-only scores look fine." });
  await tasks.writeBrief({ code, text: known, why: "Found the power-only trap", agent: "Theory" });
  assert.equal(tasks.get(code)?.brief?.text, known);
  assert.equal(tasks.get(code)?.briefProposal, undefined);

  // The goal changes too: the new Known so far lands, the new Goal waits.
  const both = brief({
    Goal: "Find out whether any loss trains a unitary.",
    "Known so far": "Phase matters.",
  });
  const written = await tasks.writeBrief({ code, text: both, why: "Widen the question", agent: "Theory" });
  assert.match(written.brief?.text ?? "", /## Goal\nFind out whether a phase-blind loss/);
  assert.match(written.brief?.text ?? "", /## Known so far\nPhase matters\./);
  assert.equal(written.briefProposal?.text, both);

  // An agent's prompt keeps the accepted Goal, with the new Known so far.
  assert.match(
    renderOwnTasks(tasks.state().tasks, "Theory") ?? "",
    /Goal\nFind out whether a phase-blind loss/,
  );

  // Accepting takes the new Goal and keeps what agents added meanwhile.
  await tasks.writeBrief({
    code,
    text: brief({ "Known so far": "Phase matters.", "Watch for": "Hidden phase gaps." }),
    why: "Added a warning",
    agent: "Numerics",
  });
  const accepted = await tasks.acceptBrief({ code });
  assert.match(accepted.brief?.text ?? "", /## Goal\nFind out whether any loss/);
  assert.match(accepted.brief?.text ?? "", /## Watch for\nHidden phase gaps\./);
  assert.deepEqual(
    accepted.briefChanges?.map((change) => [change.by, change.why]),
    [
      [undefined, "First brief"],
      ["Theory", "Found the power-only trap"],
      ["Theory", "Widen the question"],
      ["Numerics", "Added a warning"],
      ["Theory", "Widen the question"],
    ],
  );
});

test("a person's brief is saved at once, can edit a waiting one, and may dismiss it", async () => {
  const { tasks } = forest();
  const { code } = await tasks.create({ kind: "goal", text: "Reach a unitary within 1e-3" });
  const first = await tasks.writeBrief({ code, text: brief() });
  assert.deepEqual(first.briefChanges, [{ at: 2, why: "First brief" }]);
  assert.equal(first.brief?.by, undefined);

  await tasks.writeBrief({ code, text: brief({ Goal: "Reach 1e-4." }), why: "Tighter", agent: "Theory" });
  assert.equal(tasks.get(code)?.briefProposal?.by, "Theory");
  const edited = await tasks.acceptBrief({ code, text: brief({ Goal: "Reach 1e-5." }) });
  assert.match(edited.brief?.text ?? "", /Goal\nReach 1e-5\./);
  assert.equal(edited.brief?.by, undefined);
  assert.equal(edited.briefChanges?.at(-1)?.why, "Tighter");

  await tasks.writeBrief({ code, text: brief({ Goal: "Reach 1e-9." }), why: "Too tight", agent: "Theory" });
  const dismissed = await tasks.dismissBrief(code);
  assert.equal(dismissed.briefProposal, undefined);
  assert.match(dismissed.brief?.text ?? "", /Goal\nReach 1e-5\./);
  // A person's own text is the brief, and clears what waited.
  await tasks.writeBrief({ code, text: brief({ Goal: "Reach 1e-4." }), why: "Tighter", agent: "Theory" });
  const replaced = await tasks.writeBrief({ code, text: brief({ Goal: "Reach 1e-3." }) });
  assert.equal(replaced.briefProposal, undefined);
  assert.equal(replaced.briefChanges?.at(-1)?.why, "Edited");
});

test("a proposed task carries its brief, so one Accept makes the task with it", async () => {
  const { tasks } = forest();
  await assert.rejects(
    tasks.propose({
      type: "new",
      kind: "question",
      text: "Does phase matter?",
      brief: "Why not?",
      by: "Lead",
    }),
    /A brief has these parts/,
  );
  const { id } = await tasks.propose({
    type: "new",
    kind: "question",
    code: "phase",
    text: "Does phase matter?",
    brief: brief(),
    by: "Lead",
  });
  const made = await tasks.accept({ id });
  const at = made.brief?.at;
  assert.deepEqual(made.brief, { at, by: "Lead", text: brief() });
  assert.deepEqual(made.briefChanges, [{ at, by: "Lead", why: "First brief" }]);
});

test("a complete task takes no brief, and completing drops a waiting one", async () => {
  const { tasks } = forest();
  const { code } = await tasks.create({ kind: "goal", text: "Reach a unitary within 1e-3" });
  await tasks.writeBrief({ code, text: brief(), why: "Draft", agent: "Lead" });
  await tasks.complete({ code });
  assert.equal(tasks.get(code)?.briefProposal, undefined);
  await assert.rejects(tasks.writeBrief({ code, text: brief(), why: "Late", agent: "Lead" }), /is complete/);
});

test("write_brief forwards the brief and says what waits, and is only for channel members", async () => {
  const { tasks } = forest();
  const { code } = await tasks.create({ kind: "question", text: "Does phase matter?" });
  const call = async (method: string, params: unknown) => {
    assert.equal(method, "tasks/writeBrief");
    return tasks.writeBrief(params as Parameters<Tasks["writeBrief"]>[0]);
  };
  const args = { code: "$Phase", text: brief(), why: "From the interview" };
  assert.match(String(await callTaskTool("write_brief", args, call, "Lead")), /waits for a person/);
  await tasks.acceptBrief({ code });
  const next = { ...args, text: brief({ "Known so far": "Phase matters." }), why: "Learned" };
  assert.match(String(await callTaskTool("write_brief", next, call, "Theory")), /saved on the task/);
  await assert.rejects(callTaskTool("write_brief", args, call), /only for channel members/);
});

test("the accepted brief reaches an agent through its task list and a $code reference, not a proposal", async () => {
  const { tasks } = forest();
  const { code } = await tasks.create({
    kind: "question",
    code: "phase",
    text: "Does a phase-blind loss train a unitary?",
    brief: brief(),
  });
  await tasks.assign({ code, agent: "Theory" }, ["Theory"]);
  await tasks.writeBrief({ code, text: brief({ Goal: "Something else." }), why: "Drift", agent: "Theory" });
  const own = renderOwnTasks(tasks.state().tasks, "Theory") ?? "";
  assert.match(own, /Brief of \$Phase:\n## Goal\nFind out whether a phase-blind loss/);
  assert.doesNotMatch(own, /Something else/);
  const task = tasks.get(code);
  assert.ok(task);
  assert.match(renderTaskContext([task], []), /Brief of \$Phase:\n## Goal\nFind out/);
  assert.match(renderTask([task], [], code), /A change to the brief is waiting for a person/);
});

test("the checker's and the critic's verdicts sit on the report, and writing the report again drops them", async () => {
  const { tasks } = forest();
  const question = await tasks.create({ kind: "question", text: "How does gamma change the decay?" });
  const verdict = (role: "check" | "critic", verdict: "approve" | "revise", text: string) =>
    tasks.writeReview({ code: question.code, role, by: "Reviewer", model: "gpt", verdict, text });
  await assert.rejects(verdict("check", "approve", "Fine."), /has no report to review/);
  await tasks.writeReport({ code: question.code, text: REPORT, agent: "Theory" });
  await verdict("check", "revise", "One quote is not in its paper.");
  const reviewed = await verdict("critic", "approve", "It answers the brief.");
  assert.deepEqual(reviewed.review?.check, {
    at: 3,
    by: "Reviewer",
    model: "gpt",
    verdict: "revise",
    text: "One quote is not in its paper.",
  });
  assert.equal(reviewed.review?.critic?.verdict, "approve");
  // A second verdict from the same role replaces the first.
  assert.equal((await verdict("check", "approve", "Fixed.")).review?.check?.text, "Fixed.");
  await assert.rejects(verdict("check", "approve", "  "), /needs its reasons/);
  const rewritten = await tasks.writeReport({ code: question.code, text: REPORT, agent: "Theory" });
  assert.equal(rewritten.review, undefined);
});

test("a person hands graphs to a task, an agent proposes them, and a bad name is refused", async () => {
  const { tasks } = forest();
  const created = await tasks.create({
    kind: "question",
    text: "How does gamma change the decay?",
    graphs: ["theory", "theory"],
  });
  assert.deepEqual(created.graphs, ["theory"]);
  assert.deepEqual(
    (await tasks.update({ code: created.code, graphs: ["theory", "personal:notes"] })).graphs,
    ["theory", "personal:notes"],
  );
  // Editing the sentence leaves the graphs alone, and an empty list removes them.
  assert.deepEqual(
    (await tasks.update({ code: created.code, text: "How does gamma shape the decay?" })).graphs,
    ["theory", "personal:notes"],
  );
  assert.equal((await tasks.update({ code: created.code, graphs: [] })).graphs, undefined);
  await assert.rejects(
    tasks.update({ code: created.code, graphs: ["../secret"] }),
    /must be a graph name, not a path/,
  );

  const { id } = await tasks.propose({
    type: "new",
    kind: "question",
    code: "tail",
    text: "Does the tail follow the envelope?",
    graphs: ["theory"],
    by: "Reviewer",
  });
  assert.deepEqual(tasks.state().proposals[0], {
    id,
    by: "Reviewer",
    at: tasks.state().proposals[0]?.at,
    type: "new",
    kind: "question",
    code: "tail",
    text: "Does the tail follow the envelope?",
    graphs: ["theory"],
  });
  assert.deepEqual((await tasks.accept({ id })).graphs, ["theory"]);
});

test("an agent reaches the graphs of its open tasks, and loses them when it leaves or the task completes", async () => {
  const { tasks } = forest();
  const question = await tasks.create({
    kind: "question",
    text: "How does gamma change the decay?",
    graphs: ["theory"],
  });
  const reach = (agent: string) => graphsFor(graphsOnTasks(tasks.state().tasks, agent));
  assert.deepEqual(reach("Theory"), ["library"]);
  await tasks.assign({ code: question.code, agent: "Theory" }, ["Theory", "Lead"]);
  assert.deepEqual(reach("Theory"), ["theory", "library"]);
  // The lead is refused on a graph it was not given, and so is a member who is not on the task.
  assert.throws(
    () => checkGraphReach("theory", reach("Lead")),
    /theory is not one of your graphs\. You may use: library\./,
  );
  await tasks.unassign({ code: question.code, agent: "Theory" });
  assert.deepEqual(reach("Theory"), ["library"]);
  await tasks.assign({ code: question.code, agent: "Theory" }, ["Theory", "Lead"]);
  await tasks.complete({ code: question.code });
  assert.deepEqual(reach("Theory"), ["library"]);
});

test("the tasks block names each handed graph with its size and what it means", async () => {
  const { tasks } = forest();
  const question = await tasks.create({
    kind: "question",
    text: "How does gamma change the decay?",
    graphs: ["theory", "personal:notes"],
  });
  await tasks.assign({ code: question.code, agent: "Theory" }, ["Theory"]);
  const text = renderOwnTasks(tasks.state().tasks, "Theory", [
    { name: "theory", items: 12, backlog: 0, about: "Papers on damped oscillators", timeline: [] },
    { name: "personal:notes", items: 3, backlog: 1, about: "", timeline: [] },
  ]);
  assert.match(text ?? "", /Graphs handed to your tasks\./);
  assert.match(text ?? "", /^- theory \(12 rows\): Papers on damped oscillators$/m);
  assert.match(text ?? "", /^- notes \(3 rows\)$/m);
  // A task with no graphs adds no block.
  const plain = forest();
  const other = await plain.tasks.create({ kind: "question", text: "How does gamma change the decay?" });
  await plain.tasks.assign({ code: other.code, agent: "Theory" }, ["Theory"]);
  assert.equal(renderOwnTasks(plain.tasks.state().tasks, "Theory")?.includes("Graphs handed"), false);
});

test("list_graphs shows each graph on one line, and propose_task passes the graphs on", async () => {
  const calls: Array<[string, unknown]> = [];
  const call = async (method: string, params: unknown) => {
    calls.push([method, params]);
    if (method === "graphs/assigned") return [{ name: "theory", groups: ["decay"] }];
    return method === "graphs/list"
      ? [
          { name: "library", items: 40, backlog: 2, about: "Every paper the agents added" },
          { name: "theory", items: 0, backlog: 0, about: "" },
        ]
      : { id: "p1", note: "Waiting." };
  };
  assert.equal(
    await callTaskTool("list_graphs", {}, call, "Lead"),
    "library (40 rows, 2 in the backlog): Every paper the agents added\ntheory (0 rows) [yours, groups: decay]",
  );
  await callTaskTool(
    "propose_task",
    { kind: "question", code: "tail", text: "Does the tail follow the envelope?", graphs: ["theory"] },
    call,
    "Lead",
  );
  assert.deepEqual(calls.at(-1), [
    "tasks/propose",
    {
      type: "new",
      kind: "question",
      code: "tail",
      text: "Does the tail follow the envelope?",
      parent: undefined,
      metric: undefined,
      graphs: ["theory"],
      by: "Lead",
    },
  ]);
});
