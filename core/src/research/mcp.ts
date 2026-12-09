import { writeSync } from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import WebSocket from "ws";
import {
  callLoginTool,
  type Elicitor,
  LOGIN_TOOLS,
  type LoginTurn,
  readElicitCaps,
} from "../agents/login-mcp.js";
import { publicLoginError } from "../agents/login-request.js";
import { CHANNEL_GUIDANCE, CHANNEL_TOOLS, callChannelTool } from "../channel/mcp.js";
import { callGraphTool, GRAPH_TOOLS } from "../graph/mcp.js";
import { callLiteratureTool, LITERATURE_GUIDANCE, LITERATURE_TOOLS } from "../literature/mcp.js";
import { callMemoryTool, MEMORY_GUIDANCE, MEMORY_TOOLS } from "../memory/mcp.js";
import { callSkillTool, SKILL_TOOLS } from "../skills/mcp.js";
import { callSummaryTool, SUMMARY_GUIDANCE, SUMMARY_TOOLS } from "../summary/mcp.js";
import { callTaskTool, codeOf, TASK_GUIDANCE, TASK_TOOLS } from "../tasks/mcp.js";
import { callWidgetTool, WIDGET_TOOLS } from "../widgets/mcp.js";

/**
 * The research tools an agent gets on `session/new`.
 * A small stdio MCP server forwards each call to the core. The core is the only git writer,
 * so a question still becomes a branch, a commit, and the M2 trailers. A raw file write would skip that.
 * ACP has no stable custom-tool method, and lilac already hands agents MCP servers.
 */

const PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05", "2024-10-07"];

/** Shown to the agent with the tools, and again as Claude's appended system prompt. The detail is the lilac-research skill. */
export const RESEARCH_GUIDANCE =
  "Write questions, tasks, and findings with the lilac tools, never as files. The lilac-research skill says how.";

export type Tool = {
  name: string;
  description: string;
  inputSchema: {
    type: "object";
    properties: Record<string, { type: string; description?: string; items?: { type: string } }>;
    required: string[];
  };
};

const summary = { type: "string" };

const RESEARCH_TOOLS: Tool[] = [
  {
    name: "list_questions",
    description: "Research questions that have a work log: id, status, and summary.",
    inputSchema: { type: "object", properties: {}, required: [] },
  },
  {
    name: "get_question",
    description:
      "One question with its tasks and findings. `id` is the codeword of the question task, or the id from list_questions.",
    inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] },
  },
  {
    name: "create_question",
    description: [
      "Propose a research question. A person accepts it, and then it is a question task that you read in list_tasks.",
      "`code` is its codeword: one word, or two joined by a hyphen, that names the subject, like damping or gamma-fit.",
      "`summary` is one plain sentence that ends with ?, at most 200 characters.",
      "`parent` is the codeword of the task it goes under, or leave it out for a top-level question.",
      "A near-copy of a task or of a proposal is refused. Only for channel members.",
    ].join(" "),
    inputSchema: {
      type: "object",
      properties: { code: { type: "string" }, summary, parent: { type: "string" } },
      required: ["code", "summary"],
    },
  },
  {
    name: "add_task",
    description:
      "Add one task to a question. `question` is the codeword of an open question task. The first task starts its work log. `summary` is the single next step.",
    inputSchema: {
      type: "object",
      properties: { question: { type: "string" }, summary },
      required: ["question", "summary"],
    },
  },
  {
    name: "add_finding",
    description:
      "Record what a task showed. `task` is the task id. `summary` is one sentence. The task becomes done.",
    inputSchema: {
      type: "object",
      properties: { task: { type: "string" }, summary },
      required: ["task", "summary"],
    },
  },
  {
    name: "start_run",
    description: [
      "Start a long command in the background, such as a training script. It keeps running if the window closes.",
      "Write outputs under .lilac/outputs/. `name` is a short label for the run list.",
      "Returns the run; the person watches its log and can stop it.",
    ].join(" "),
    inputSchema: {
      type: "object",
      properties: { command: { type: "string" }, name: { type: "string" } },
      required: ["command"],
    },
  },
];

/** Every tool the `lilac` server has, apart from the channel tools a member gets. */
export const TOOLS = [...RESEARCH_TOOLS, ...LITERATURE_TOOLS, ...TASK_TOOLS, ...SUMMARY_TOOLS];

export type CoreCall = (method: string, params: unknown) => Promise<unknown>;

/**
 * What `session/new` needs to spawn this server against a running core.
 * `agent` names the channel member it serves, which adds `ask_agent` with that member as the caller.
 */
export function researchMcpServer(coreUrl: string, agent?: string) {
  const script = fileURLToPath(import.meta.url);
  // Dev runs the TypeScript source through tsx. A built core runs the compiled file.
  const tsx = fileURLToPath(new URL("../../node_modules/tsx/dist/cli.mjs", import.meta.url));
  const args = script.endsWith(".ts") ? [tsx, script] : [script];
  return {
    name: "lilac",
    command: process.execPath,
    args,
    env: [
      { name: "LILAC_CORE_URL", value: coreUrl },
      ...(agent ? [{ name: "LILAC_AGENT", value: agent }] : []),
      // In the app, execPath is the Electron helper. MCP clients pass stdio servers only a whitelisted
      // env, so the flag that makes it run as Node must be part of the config itself.
      // Without it the helper exits before initialize.
      ...(process.versions.electron ? [{ name: "ELECTRON_RUN_AS_NODE", value: "1" }] : []),
    ],
  };
}

/** One MCP tool call, turned into a core method. Errors stay in the tool result so the agent can read them. */
export async function callResearchTool(
  name: string,
  args: Record<string, unknown>,
  call: CoreCall,
  agent?: string,
  turn?: LoginTurn,
) {
  try {
    const result = await dispatch(name, args, call, agent, turn);
    // An agent's reply is prose, so it goes back as written rather than as a JSON string.
    const text = typeof result === "string" ? result : JSON.stringify(result);
    return { content: [{ type: "text" as const, text }], isError: false };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { content: [{ type: "text" as const, text: message }], isError: true };
  }
}

async function dispatch(
  name: string,
  args: Record<string, unknown>,
  call: CoreCall,
  agent?: string,
  turn?: LoginTurn,
) {
  if (name === "list_questions") return call("questions/list", undefined);
  if (name === "get_question") return call("questions/get", { id: codeOf(text(args, "id")) ?? "" });
  if (name === "create_question")
    return callTaskTool(
      "propose_task",
      { kind: "question", code: args.code, text: text(args, "summary"), parent: args.parent },
      call,
      agent,
    );
  if (name === "add_task")
    return call("questions/addTask", {
      questionId: codeOf(text(args, "question")) ?? "",
      summary: text(args, "summary"),
    });
  if (name === "add_finding")
    return call("questions/addFinding", { taskId: text(args, "task"), summary: text(args, "summary") });
  if (name === "start_run")
    return call("runs/start", { command: text(args, "command"), name: optionalText(args, "name") });
  const cited = await callLiteratureTool(name, args, call, agent);
  if (cited !== undefined) return cited;
  const summarized = await callSummaryTool(name, args, call);
  if (summarized !== undefined) return summarized;
  const tracked = await callTaskTool(name, args, call, agent);
  if (tracked !== undefined) return tracked;
  const answered = await callChannelTool(name, args, call, agent);
  if (answered !== undefined) return answered;
  const remembered = await callMemoryTool(name, args, call, agent);
  if (remembered !== undefined) return remembered;
  const read = await callGraphTool(name, args, call, agent);
  if (read !== undefined) return read;
  const learned = await callSkillTool(name, args, call, agent);
  if (learned !== undefined) return learned;
  const shown = await callWidgetTool(name, args, call, agent);
  if (shown !== undefined) return shown;
  const signedIn = await callLoginTool(name, args, call, agent, turn);
  if (signedIn !== undefined) return signedIn;
  throw new Error(`Unknown tool: ${name}`);
}

function optionalText(args: Record<string, unknown>, key: string) {
  return typeof args[key] === "string" ? args[key] : undefined;
}

function text(args: Record<string, unknown>, key: string) {
  const value = args[key];
  if (typeof value !== "string" || !value.trim()) throw new Error(`Need a ${key}`);
  return value;
}

type Rpc = { jsonrpc?: string; id?: number | string; method?: string; params?: Record<string, unknown> };

/** Answer one MCP request. Notifications (no id) get no reply. */
export async function replyToMcp(message: Rpc, call: CoreCall, agent?: string, turn?: LoginTurn) {
  if (message.id === undefined) return undefined;
  const id = message.id;
  try {
    return { jsonrpc: "2.0", id, result: await mcpResult(message, call, agent, turn) };
  } catch (error) {
    return {
      jsonrpc: "2.0",
      id,
      error: { code: -32603, message: error instanceof Error ? error.message : String(error) },
    };
  }
}

/** `agent` is the channel member this server serves. Only a member gets the channel tool. */
async function mcpResult(message: Rpc, call: CoreCall, agent?: string, turn?: LoginTurn) {
  const params = message.params ?? {};
  if (message.method === "initialize") {
    const requested = typeof params.protocolVersion === "string" ? params.protocolVersion : "";
    return {
      protocolVersion: PROTOCOL_VERSIONS.includes(requested) ? requested : PROTOCOL_VERSIONS[2],
      capabilities: { tools: { listChanged: false } },
      serverInfo: { name: "lilac", version: "0.0.0" },
      instructions: [
        RESEARCH_GUIDANCE,
        LITERATURE_GUIDANCE,
        TASK_GUIDANCE,
        SUMMARY_GUIDANCE,
        ...(agent ? [CHANNEL_GUIDANCE, MEMORY_GUIDANCE] : []),
      ].join(" "),
    };
  }
  if (message.method === "ping") return {};
  if (message.method === "tools/list") {
    if (!agent) return { tools: TOOLS };
    // Graph tools appear only for an agent that has a graph.
    const owns = ((await call("graphs/assigned", { agent })) as unknown[]).length > 0;
    return {
      tools: [
        ...TOOLS,
        ...CHANNEL_TOOLS,
        ...MEMORY_TOOLS,
        ...SKILL_TOOLS,
        ...WIDGET_TOOLS,
        ...LOGIN_TOOLS,
        ...(owns ? GRAPH_TOOLS : []),
      ],
    };
  }
  if (message.method === "tools/call") {
    const name = typeof params.name === "string" ? params.name : "";
    const args =
      params.arguments && typeof params.arguments === "object"
        ? (params.arguments as Record<string, unknown>)
        : {};
    return callResearchTool(name, args, call, agent, turn);
  }
  throw new Error(`Method not found: ${message.method}`);
}

/**
 * One stdio session. Tool calls run concurrently, and a login can wait on `elicitation/create`
 * while the next line (the person's answer) is read.
 */
export function attachMcpSession({
  call,
  agent,
  write,
}: {
  call: CoreCall;
  agent?: string;
  write: (message: unknown) => void;
}) {
  const pending = new Map<string, (result: unknown, error?: string) => void>();
  let next = 0;
  let caps = { form: false, url: false };
  const elicit: Elicitor = (params) =>
    new Promise((resolve, reject) => {
      const id = `elicit-${++next}`;
      pending.set(id, (result, error) => {
        if (error) reject(publicLoginError(new Error(error)));
        else resolve((result ?? {}) as { action?: string });
      });
      write({ jsonrpc: "2.0", id, method: "elicitation/create", params });
    });
  return {
    async onLine(line: string) {
      const trimmed = line.trim();
      if (!trimmed) return;
      const message = JSON.parse(trimmed) as Rpc & {
        result?: unknown;
        error?: { message?: string };
      };
      // A response to a prompt we sent. Client requests always carry a method.
      if (message.method === undefined && message.id !== undefined) {
        const done = pending.get(String(message.id));
        if (!done) return;
        pending.delete(String(message.id));
        if (message.error) done(undefined, message.error.message ?? "The login prompt failed.");
        else done(message.result);
        return;
      }
      if (message.method === "initialize") caps = readElicitCaps(message.params?.capabilities);
      const reply = await replyToMcp(message, call, agent, {
        elicit,
        caps,
        complete: (elicitationId) =>
          write({
            jsonrpc: "2.0",
            method: "notifications/elicitation/complete",
            params: { elicitationId },
          }),
      });
      if (reply) write(reply);
    },
  };
}

/**
 * Stdio loop. One JSON-RPC message per line, which is what the MCP client reads.
 * Calls run concurrently, so parallel asks do not wait on each other. Each reply is one whole write.
 */
export function serveResearchMcp(call: CoreCall = callCore, agent = process.env.LILAC_AGENT) {
  const session = attachMcpSession({
    call,
    agent,
    write: (message) => writeSync(1, `${JSON.stringify(message)}\n`),
  });
  const lines = createInterface({ input: process.stdin });
  lines.on("line", (line) => {
    void session.onLine(line);
  });
}

function callCore(method: string, params: unknown) {
  const url = process.env.LILAC_CORE_URL;
  if (!url) return Promise.reject(new Error("LILAC_CORE_URL is not set"));
  return new Promise<unknown>((resolve, reject) => {
    const socket = new WebSocket(url);
    socket.once("error", reject);
    socket.once("open", () => {
      socket.send(JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }));
    });
    socket.on("message", (data) => {
      const message = JSON.parse(data.toString()) as {
        id?: number;
        result?: unknown;
        error?: { message: string };
      };
      if (message.id !== 1) return;
      socket.close();
      if (message.error) reject(new Error(message.error.message));
      else resolve(message.result);
    });
  });
}

// Spawned by the agent. Importing this module from the core must not start the loop.
const self = fileURLToPath(import.meta.url);
const launched = process.argv.some((arg) => path.resolve(arg) === self);
if (launched) serveResearchMcp();
