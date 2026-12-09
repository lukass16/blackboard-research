import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { LOGIN_TOOLS } from "../agents/login-mcp.js";
import { CHANNEL_TOOLS } from "../channel/mcp.js";
import { MEMORY_TOOLS } from "../memory/mcp.js";
import type { Handlers } from "../server.js";
import { startServer } from "../server.js";
import { SKILL_TOOLS } from "../skills/mcp.js";
import { SUMMARY_TOOLS } from "../summary/mcp.js";
import { openTasks } from "../tasks/store.js";
import { WIDGET_TOOLS } from "../widgets/mcp.js";
import { callResearchTool, RESEARCH_GUIDANCE, replyToMcp, researchMcpServer } from "./mcp.js";
import { openResearch } from "./tree.js";

test("the always-on guidance is short and points at the lilac-research skill", () => {
  assert.match(RESEARCH_GUIDANCE, /lilac tools/);
  assert.match(RESEARCH_GUIDANCE, /lilac-research/);
  assert.ok(RESEARCH_GUIDANCE.length < 200);
});

test("inside Electron the server config carries ELECTRON_RUN_AS_NODE, since MCP clients drop the parent env", () => {
  const names = () => researchMcpServer("ws://core", "Theory").env.map((entry) => entry.name);
  assert.deepEqual(names(), ["LILAC_CORE_URL", "LILAC_AGENT"]);
  Object.defineProperty(process.versions, "electron", { value: "39.0.0", configurable: true });
  try {
    const spec = researchMcpServer("ws://core", "Theory");
    assert.equal(spec.command, process.execPath);
    assert.deepEqual(spec.env, [
      { name: "LILAC_CORE_URL", value: "ws://core" },
      { name: "LILAC_AGENT", value: "Theory" },
      { name: "ELECTRON_RUN_AS_NODE", value: "1" },
    ]);
  } finally {
    delete (process.versions as Record<string, string | undefined>).electron;
  }
});

test("a proposed question is accepted, then a task makes its branch and a finding follows", {
  timeout: 20_000,
}, async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "lilac-mcp-"));
  const research = await openResearch(dir);
  const tasks = await openTasks(dir, () => {});
  const seen: string[] = [];
  let publish: (id: string) => void = () => {};
  const server = startServer(
    {
      ...unused(),
      "questions/list": () => research.listQuestions(),
      "questions/get": ({ id }) => research.getQuestion(id),
      "tasks/propose": (params) => tasks.propose(params),
      "questions/addTask": async ({ questionId, summary }) => {
        // The same rule as the core: only an open question task gets work, and its branch starts here.
        const question = await tasks.linkResearch(questionId);
        await research.ensureQuestion(question.research, question.text);
        const task = await research.addTask(question.research, summary);
        publish(question.research);
        return task;
      },
      "questions/addFinding": async ({ taskId, summary }) => {
        const finding = await research.addFinding(taskId, summary);
        publish(finding.question);
        return finding;
      },
    },
    0,
  );
  publish = (id) => {
    seen.push(id);
    server.notify("questions/updated", { id });
  };
  const url = await server.listening;
  const spec = researchMcpServer(url, "Theory");
  const child = spawn(spec.command, spec.args, {
    env: { ...process.env, LILAC_CORE_URL: spec.env[0]?.value, LILAC_AGENT: spec.env[1]?.value },
    stdio: ["pipe", "pipe", "inherit"],
  });
  try {
    const init = await rpc(child, {
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2025-03-26" },
    });
    assert.equal(init.result.protocolVersion, "2025-03-26");
    assert.match(String(init.result.instructions), /lilac tools/);

    const listed = await rpc(child, { jsonrpc: "2.0", id: 2, method: "tools/list" });
    const names = (listed.result.tools as Array<{ name: string; description: string }>).map(
      (tool) => tool.name,
    );
    assert.deepEqual(names, [
      "list_questions",
      "get_question",
      "create_question",
      "add_task",
      "add_finding",
      "start_run",
      "search_papers",
      "add_source",
      "import_bibtex",
      "list_sources",
      "cite",
      "list_tasks",
      "report_progress",
      "propose_task",
      "write_brief",
      "write_report",
      "check_report",
      "list_graphs",
      "propose_done",
      ...SUMMARY_TOOLS.map((tool) => tool.name),
      ...CHANNEL_TOOLS.map((tool) => tool.name),
      ...MEMORY_TOOLS.map((tool) => tool.name),
      ...SKILL_TOOLS.map((tool) => tool.name),
      ...WIDGET_TOOLS.map((tool) => tool.name),
      ...LOGIN_TOOLS.map((tool) => tool.name),
    ]);

    const call = (id: number, name: string, args: object) =>
      rpc(child, { jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } });

    // The agent only proposes. Nothing exists, and no branch, until a person accepts.
    const proposed = await call(3, "create_question", {
      code: "Damping",
      summary: "How does damping change the envelope?",
    });
    assert.equal(proposed.result.isError, false);
    const waiting = tasks.state().proposals;
    assert.deepEqual(
      waiting.map((proposal) => [proposal.by, proposal.type === "new" && proposal.kind]),
      [["Theory", "question"]],
    );
    assert.deepEqual(tasks.state().tasks, []);
    const early = await call(4, "add_task", { question: "damping", summary: "Read gamma." });
    assert.equal(early.result.isError, true);
    assert.match(early.result.content[0]?.text ?? "", /Propose the question first/);
    assert.deepEqual(await research.listQuestions(), []);

    const [proposal] = waiting;
    const question = await tasks.accept({ id: proposal?.id ?? "" });
    assert.equal(question.code, "damping");
    const tasked = await call(5, "add_task", {
      question: "$Damping",
      summary: "Read what gamma does to the decay.",
    });
    const task = JSON.parse(tasked.result.content[0].text) as { id: string };
    const found = await call(6, "add_finding", {
      task: task.id,
      summary: "Raising gamma shrinks the envelope.",
    });
    assert.equal(found.result.isError, false);

    const detail = await research.getQuestion(question.code);
    assert.equal(detail.tasks.length, 1);
    assert.equal(detail.tasks[0]?.task.id, task.id);
    assert.equal(detail.tasks[0]?.task.status, "done");
    assert.equal(detail.tasks[0]?.findings[0]?.summary, "Raising gamma shrinks the envelope.");
    const history = await research.history(question.code);
    assert.ok(history.some((commit) => commit.task === task.id && commit.status === "open"));
    assert.ok(
      history.some((commit) => commit.task === task.id && commit.finding && commit.status === "proposed"),
    );
    assert.deepEqual(seen, [question.code, question.code]);

    // A rename leaves the work log where it is: the next task lands on the same branch.
    await tasks.update({ code: "damping", rename: "Envelope" });
    assert.equal(tasks.get("envelope")?.research, "damping");
    const next = await call(7, "add_task", { question: "Envelope", summary: "Fit the decay rate." });
    assert.equal(next.result.isError, false);
    assert.deepEqual(
      (await research.listQuestions()).map((listed) => listed.id),
      ["damping"],
    );
    assert.equal((await research.getQuestion("damping")).tasks.length, 2);
    // The old codeword names the work log now, so no other task may take it.
    await assert.rejects(
      tasks.create({ kind: "question", code: "damping", text: "Is damping linear?" }),
      /Damping is taken/,
    );
  } finally {
    child.kill();
    await server.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("create_question files a proposal for a question task", async () => {
  const calls: Array<[string, unknown]> = [];
  const result = await callResearchTool(
    "create_question",
    { code: "Peaks", summary: "Does frequency move the peaks?", parent: "$Gamma-Fit" },
    async (method, params) => {
      calls.push([method, params]);
      return { id: "ab12cd34", note: "Waiting for a person to accept it." };
    },
    "Theory",
  );
  assert.equal(result.isError, false);
  assert.deepEqual(calls, [
    [
      "tasks/propose",
      {
        type: "new",
        kind: "question",
        code: "Peaks",
        text: "Does frequency move the peaks?",
        parent: "gamma-fit",
        metric: undefined,
        by: "Theory",
      },
    ],
  ]);
});

test("create_question is for channel members, since a proposal names who made it", async () => {
  const result = await callResearchTool(
    "create_question",
    { summary: "Does frequency move the peaks?" },
    async () => {
      throw new Error("should not be called");
    },
  );
  assert.equal(result.isError, true);
  assert.match(result.content[0]?.text ?? "", /only for channel members/);
});

test("start_run asks the core to start a background run", async () => {
  let started: unknown;
  const result = await callResearchTool(
    "start_run",
    { command: "python train.py", name: "train" },
    async (method, params) => {
      assert.equal(method, "runs/start");
      started = params;
      return { id: "abc12345", state: "running" };
    },
  );
  assert.equal(result.isError, false);
  assert.deepEqual(started, { command: "python train.py", name: "train" });
});

test("a tool error is returned to the agent, not thrown as a protocol error", async () => {
  const reply = await replyToMcp(
    { id: 1, method: "tools/call", params: { name: "create_question", arguments: { summary: "" } } },
    async () => {
      throw new Error("should not be called");
    },
  );
  const result = reply && "result" in reply ? reply.result : undefined;
  assert.equal(result && "isError" in result && result.isError, true);
});

type RpcResult = {
  protocolVersion?: string;
  instructions?: string;
  tools?: Array<{ name: string; description: string }>;
  content: Array<{ text: string }>;
  isError?: boolean;
};

function rpc(child: ReturnType<typeof spawn>, request: object): Promise<{ result: RpcResult }> {
  return new Promise((resolve, reject) => {
    let buffer = "";
    const onData = (chunk: Buffer) => {
      buffer += chunk.toString();
      const newline = buffer.indexOf("\n");
      if (newline < 0) return;
      child.stdout?.off("data", onData);
      resolve(JSON.parse(buffer.slice(0, newline)));
    };
    child.stdout?.on("data", onData);
    child.once("exit", (code) => reject(new Error(`mcp server exited ${code}`)));
    child.stdin?.write(`${JSON.stringify(request)}\n`);
  });
}

/** The test server only speaks the research methods. */
function unused(): Omit<
  Handlers,
  "questions/list" | "questions/get" | "questions/addTask" | "questions/addFinding"
> {
  const fail = () => {
    throw new Error("not used");
  };
  return {
    health: fail,
    "notes/list": fail,
    "files/list": fail,
    "files/ignored": fail,
    "notes/read": fail,
    "files/read": fail,
    "changes/log": fail,
    "changes/read": fail,
    "notes/write": fail,
    "summary/read": fail,
    "summary/write": fail,
    "artefacts/list": fail,
    "artefacts/read": fail,
    "artefacts/write": fail,
    "widgets/read": fail,
    "widgets/apply": fail,
    "widgets/save": fail,
    "widgets/list": fail,
    "widgets/create": fail,
    "widgets/update": fail,
    "widgets/show": fail,
    "pdfs/convert": fail,
    "pdfs/conversion": fail,
    "graphs/list": fail,
    "graphs/site": fail,
    "graphs/read": fail,
    "graphs/assigned": () => [],
    "graphs/query": fail,
    "graphs/row": fail,
    "graphs/map": fail,
    "graphs/show": fail,
    "graphs/add": fail,
    "graphs/annotate": fail,
    "graphs/about": fail,
    "graphs/create": fail,
    "graphs/update": fail,
    "graphs/move": fail,
    "graphs/detach": fail,
    "graphs/pdf": fail,
    "graphs/sync": fail,
    "graphs/addPdf": fail,
    "graphs/addFiles": fail,
    "graphs/original": fail,
    "graphs/handoff": fail,
    "graphs/makeToken": fail,
    "agents/list": fail,
    "agents/add": fail,
    "agents/tree": fail,
    "agents/now": fail,
    "agents/interrupt": fail,
    "agents/analysis": fail,
    "agents/dream": fail,
    "skills/propose": fail,
    "skills/proposals": fail,
    "skills/accept": fail,
    "skills/dismiss": fail,
    "memory/remember": fail,
    "memory/recall": fail,
    "memory/rewrite": fail,
    "memory/files": fail,
    "memory/read": fail,
    "memory/write": fail,
    "memory/restore": fail,
    "profiles/read": fail,
    "profiles/write": fail,
    "agents/roster": fail,
    "agents/catalog": fail,
    "agents/edit": fail,
    "agents/create": fail,
    "agents/remove": fail,
    "roster/state": fail,
    "roster/restore": fail,
    "roster/list": fail,
    "roster/save": fail,
    "roster/pull": fail,
    "agents/propose": fail,
    "agents/proposals": fail,
    "agents/proposals/accept": fail,
    "agents/proposals/dismiss": fail,
    "channel/send": fail,
    "channel/history": fail,
    "channel/settled": fail,
    "sync/status": fail,
    "sync/on": fail,
    "sync/off": fail,
    "sync/delete": fail,
    "sync/placement": fail,
    "sync/place": fail,
    "sync/join": fail,
    "channel/ask": fail,
    "channel/thread/open": fail,
    "channel/thread/close": fail,
    "channel/thread/read": fail,
    "channel/thread/list": fail,
    "channel/thread/verdict": fail,
    "channel/thread/continue": fail,
    "cost/read": fail,
    "channel/thread/stop": fail,
    "channel/thread/invite": fail,
    "channel/thread/edit": fail,
    "channel/topology": fail,
    "channel/topology/set": fail,
    "command/send": fail,
    "permission/respond": fail,
    "permissions/read": fail,
    "permissions/set": fail,
    "access/read": fail,
    "access/set": fail,
    "trace/list": fail,
    "questions/history": fail,
    "review/list": fail,
    "review/set": fail,
    "graph/read": fail,
    "map/read": fail,
    "context/links/list": fail,
    "context/links/add": fail,
    "context/links/remove": fail,
    "context/links/refresh": fail,
    "runs/list": fail,
    "tasks/list": fail,
    "tasks/create": fail,
    "tasks/update": fail,
    "tasks/complete": fail,
    "tasks/reopen": fail,
    "tasks/remove": fail,
    "tasks/report": fail,
    "tasks/writeReport": fail,
    "tasks/writeBrief": fail,
    "tasks/acceptBrief": fail,
    "tasks/dismissBrief": fail,
    "tasks/checkReport": fail,
    "tasks/writeReview": fail,
    "tasks/read": fail,
    "tasks/propose": fail,
    "tasks/accept": fail,
    "tasks/dismiss": fail,
    "tasks/assign": fail,
    "tasks/unassign": fail,
    "runs/start": fail,
    "runs/stop": fail,
    "runs/log": fail,
    "terminal/open": fail,
    "terminal/write": fail,
    "terminal/resize": fail,
    "terminal/close": fail,
    "sources/list": fail,
    "sources/cite": fail,
    "literature/search": fail,
    "literature/add": fail,
    "literature/importBibtex": fail,
    "sandbox/wrap": fail,
    "skills/list": fail,
    "skills/read": fail,
    "skills/create": fail,
    "skills/import": fail,
    "skills/copy": fail,
    "skills/remove": fail,
    "settings/read": fail,
    "models/list": fail,
    "transcripts/read": fail,
    "transcripts/set": fail,
    "keys/status": fail,
    "logins/status": fail,
    "logins/start": fail,
    "logins/begin": fail,
    "logins/wait": fail,
    "logins/cancel": fail,
    "tools/install": fail,
    "keys/set": fail,
    "mcp/list": fail,
    "mcp/save": fail,
    "mcp/remove": fail,
    "mcp/test": fail,
    "mcp/signin": fail,
    "budget/read": fail,
  };
}
