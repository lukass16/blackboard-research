import type { AssignedGraph, EvidenceLine, GraphSummary } from "../protocol.js";
import type { CoreCall, Tool } from "../research/mcp.js";
import { BRIEF_PARTS } from "./brief.js";
import { formatEvidence } from "./check.js";
import { REPORT_SECTIONS } from "./report.js";

/**
 * The task tools, served by the same `lilac` MCP server as the research tools. They forward
 * to the core, which owns `.lilac/tasks.json`. A channel member's report also links it to the task.
 * An agent reads, reports, and proposes. A person decides: nothing here creates or completes a task.
 */

/** Shown to every agent with the tools. */
export const TASK_GUIDANCE =
  "A task is a goal or a question the project works toward, kept high level. A goal is work to do. A question is research, and you answer it with a report (write_report). Read them with list_tasks, report on one with report_progress, keep its brief with write_brief, and propose a new one with propose_task or that one is done with propose_done. A person accepts every proposal. Small steps and to-dos never go there, and you never complete a task. Each has a codeword, and messages refer to a task as $codeword. The lilac-tasks skill says how.";

const text = { type: "string" };

export const TASK_TOOLS: Tool[] = [
  {
    name: "list_tasks",
    description: [
      "The open tasks as a tree: codeword, kind, status, agents, text, metric, and latest report.",
      "Give `code` to read one task in full, with the chain above it, the tasks below, and every report.",
      "Set `archive` to true for the complete tasks, with outcomes and reports, to retrace how a decision was reached.",
    ].join(" "),
    inputSchema: {
      type: "object",
      properties: { code: text, archive: { type: "boolean" } },
      required: [],
    },
  },
  {
    name: "report_progress",
    description:
      "Say how a task is going, in one sentence of plain text (no numbers needed): what you tried, what it showed, what you try next. This puts you on the task.",
    inputSchema: { type: "object", properties: { code: text, text }, required: ["code", "text"] },
  },
  {
    name: "propose_task",
    description: [
      "Propose a new goal (something to do) or question (something research can answer). A person accepts it before it exists.",
      "`code` is its codeword: one word, or two joined by a hyphen, that names the subject, like damping or gamma-fit. It must not be taken, and a person may change it.",
      "`text` is one plain sentence of at most 200 characters, with no list and no code. A question ends with ?, a goal does not.",
      "`parent` is the code of the task it goes under, or leave it out for a top-level task. `metric` is an optional few words on what to optimize.",
      "`brief` is optional: the task's brief (see write_brief), so one Accept makes the task with its brief.",
      "`graphs` optionally names graphs from list_graphs that everyone on the task may read and add to once a person accepts.",
      "High level only: a step or a to-do is never a task.",
      "Refused: a near-copy of a task or of a proposal waiting or dismissed, more than 3 levels deep, a parent with 5 open tasks below it, and more than 3 of your proposals waiting (8 in all).",
    ].join(" "),
    inputSchema: {
      type: "object",
      properties: {
        kind: text,
        code: text,
        text,
        parent: text,
        metric: text,
        brief: text,
        graphs: { type: "array", items: text },
      },
      required: ["kind", "code", "text"],
    },
  },
  {
    name: "write_brief",
    description: [
      "Write or update the brief of a task: what it means, kept short, in Markdown. Send the whole brief.",
      `It has these parts in this order, each as a "## " heading, none empty: ${BRIEF_PARTS.join(", ")}. At most 4000 characters.`,
      "Goal is what is wanted. Done looks like is how a person will know. Out of scope is what to leave alone. Known so far is what is already settled. Watch for is what to avoid or check.",
      "`why` is one line on what changed.",
      "Your first brief waits for a person to accept it. After that, a change to Known so far or Watch for is saved at once, and a change to Goal, Done looks like or Out of scope waits for a person while work goes on with the accepted text.",
      "Add what you learn to Known so far and Watch for, and keep the other parts as they are.",
    ].join(" "),
    inputSchema: {
      type: "object",
      properties: { code: text, text, why: text },
      required: ["code", "text", "why"],
    },
  },
  {
    name: "write_report",
    description: [
      "Write the research report of a question: its answer, for a person to read. Markdown, plain words, no jargon, findings first.",
      `It has these sections in this order, each as a "## " heading: ${REPORT_SECTIONS.join(", ")}. "## Open points" may follow.`,
      "Answer is two or three sentences. What we found is one finding per line with the evidence it rests on. How we tested it names each test and what it showed. Sources lists the papers, data, and files.",
      "Link evidence so a person can open it: a file path, a run name, finding:<id>, or source:<id>. Put a quote in double quotes on the same line as the source:<key> it comes from, and run check_report before you finish.",
      "Writing again replaces the report. Only for an open question.",
    ].join(" "),
    inputSchema: { type: "object", properties: { code: text, text }, required: ["code", "text"] },
  },
  {
    name: "check_report",
    description: [
      "Check the report of a question against what it cites. Returns one line per item: ok, warn or fail.",
      "A line that quotes a paper in double quotes and names it with source:<key> is a claim.",
      "Hard checks (fail): every source:<key> is a paper the project has, and every quote is found in the text of a paper named on its line.",
      "Soft checks (warn): a link opens, and each number in a claim also appears in its quote.",
      "Fix every fail before you finish. A quote may skip words with an ellipsis.",
    ].join(" "),
    inputSchema: { type: "object", properties: { code: text }, required: ["code"] },
  },
  {
    name: "list_graphs",
    description:
      "The project's graphs, one line each: name, number of rows, newest row, and what it means. Yours are marked with their groups: open one with map_graph. Use it to pick graphs for a task (propose_task graphs) or a new agent (propose_agent). You may use a graph only once it is yours or handed to a task you are on.",
    inputSchema: { type: "object", properties: {}, required: [] },
  },
  {
    name: "propose_done",
    description:
      "Say you think a task is done, with the outcome in one sentence. A question needs its report first (write_report). A person decides whether to complete it, so keep reporting until they do. One proposal waits per task.",
    inputSchema: { type: "object", properties: { code: text, outcome: text }, required: ["code", "outcome"] },
  },
];

/** The result for a task tool, or `undefined` if `name` is not one. `agent` is the calling member, if any. */
export async function callTaskTool(
  name: string,
  args: Record<string, unknown>,
  call: CoreCall,
  agent?: string,
) {
  if (!TASK_TOOLS.some((tool) => tool.name === name)) return undefined;
  if ((name.startsWith("propose_") || name === "write_brief") && !agent)
    throw new Error(`${name} is only for channel members`);
  const code = codeOf(args.code);
  if (name === "list_graphs") {
    // A member's own graphs are marked with their groups, and open with map_graph.
    const yours = new Map(
      (agent ? ((await call("graphs/assigned", { agent })) as AssignedGraph[]) : []).map((graph) => [
        graph.name,
        graph.groups,
      ]),
    );
    return (
      ((await call("graphs/list", undefined)) as GraphSummary[])
        .map((graph) => {
          const groups = yours.get(graph.name);
          return `${graph.name} (${graph.items} rows${graph.backlog ? `, ${graph.backlog} in the backlog` : ""}${graph.newest ? `, newest ${graph.newest}` : ""})${graph.about ? `: ${graph.about}` : ""}${groups ? ` [yours${groups.length ? `, groups: ${groups.join(", ")}` : ""}]` : ""}`;
        })
        .join("\n") || "There are no graphs yet."
    );
  }
  if (name === "list_tasks") {
    const read = (await call("tasks/read", { code, archive: args.archive === true, agent })) as {
      text: string;
    };
    return read.text;
  }
  if (name === "propose_task") {
    if (args.kind !== "goal" && args.kind !== "question") throw new Error("kind is goal or question");
    return call("tasks/propose", {
      type: "new",
      kind: args.kind,
      code: need(args, "code"),
      text: need(args, "text"),
      parent: codeOf(args.parent),
      metric: typeof args.metric === "string" ? args.metric : undefined,
      ...(typeof args.brief === "string" ? { brief: args.brief } : {}),
      ...(Array.isArray(args.graphs) ? { graphs: args.graphs.map(String) } : {}),
      by: agent,
    });
  }
  if (!code) throw new Error("Need a code");
  if (name === "propose_done")
    return call("tasks/propose", { type: "done", code, outcome: need(args, "outcome"), by: agent });
  if (name === "write_brief") {
    const task = (await call("tasks/writeBrief", {
      code,
      text: need(args, "text"),
      why: need(args, "why"),
      ...(agent ? { agent } : {}),
    })) as { briefProposal?: { by?: string } };
    return task.briefProposal?.by === agent
      ? "Saved. Part of it waits for a person to accept it, and work goes on with the accepted brief."
      : "The brief is saved on the task. Every agent on it reads the change on its next turn.";
  }
  if (name === "check_report")
    return formatEvidence(
      (await call("tasks/checkReport", { code, ...(agent ? { agent } : {}) })) as EvidenceLine[],
    );
  if (name === "write_report") {
    await call("tasks/writeReport", { code, text: need(args, "text"), ...(agent ? { agent } : {}) });
    // The agent just wrote the text, so it gets a short note back and not the report again.
    return "The report is saved on the task. A person reads it from the Tasks table.";
  }
  return call("tasks/report", { code, text: need(args, "text"), ...(agent ? { agent } : {}) });
}

/** A code as an agent may write it: `$Login` and `login` are the same task. */
export function codeOf(value: unknown) {
  const code = typeof value === "string" ? value.trim().replace(/^\$/, "").toLowerCase() : "";
  return code || undefined;
}

function need(args: Record<string, unknown>, key: string) {
  const value = args[key];
  if (typeof value !== "string" || !value.trim()) throw new Error(`Need a ${key}`);
  return value;
}
