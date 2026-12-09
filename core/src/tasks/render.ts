import {
  codeword,
  type GraphSummary,
  graphLabel,
  type TrackedTask,
  taskStatus,
  taskTree,
} from "../protocol.js";
import { renderBrief } from "./brief.js";
import { KIND_MODE, reportAnswer } from "./report.js";

/** What agents read: plain text, so the tasks cost few tokens and need no parsing. */

const day = (at: number) => new Date(at).toISOString().slice(0, 10);

/** The open forest as an indented tree. `agent` marks the tasks the reader is on. */
export function renderTree(
  tasks: readonly TrackedTask[],
  working: readonly string[],
  agent?: string,
): string {
  const open = tasks.filter((task) => !task.completedAt);
  const lines: string[] = [];
  for (const { task, depth } of taskTree(open)) {
    const who = task.agents.length > 0 ? `, agents: ${task.agents.join(" ")}` : "";
    const metric = task.metric ? ` (optimize: ${task.metric})` : "";
    const latest = task.reports.at(-1);
    const report = latest ? ` Latest: ${latest.text}` : "";
    const you = agent && task.agents.includes(agent) ? " <- you are on this" : "";
    lines.push(
      `${"  ".repeat(depth)}- ${codeword(task.code)} [${task.kind}, ${taskStatus(task, working)}${who}] ${task.text}${metric}${report}${you}`,
    );
  }
  if (lines.length === 0) lines.push("Nothing is open.");
  const archived = tasks.length - open.length;
  if (archived > 0)
    lines.push(
      `${archived} complete task${archived === 1 ? " is" : "s are"} in the archive: list_tasks with archive.`,
    );
  return lines.join("\n");
}

/**
 * What a member reads at the start of a turn: the tasks it is on, their briefs, and how to work on each kind it holds.
 * Graphs handed to those tasks follow, each with its size and what it means. `undefined` for a member on nothing.
 */
export function renderOwnTasks(
  tasks: readonly TrackedTask[],
  member: string,
  graphs: readonly GraphSummary[] = [],
): string | undefined {
  const own = tasks.filter((task) => !task.completedAt && task.agents.includes(member));
  if (own.length === 0) return undefined;
  const modes = (["goal", "question"] as const)
    .filter((kind) => own.some((task) => task.kind === kind))
    .map((kind) => KIND_MODE[kind]);
  // The member is about to work on these, so they read as active. A fixed status keeps the text stable between turns.
  // The briefs sit in the same text, so a change to one reaches the agent on its next turn.
  const briefs = own.flatMap((task) => renderBrief(task) ?? []);
  const handed = [...new Set(own.flatMap((task) => task.graphs ?? []))].map((name) => {
    const graph = graphs.find((other) => other.name === name);
    return `- ${graphLabel(name)}${graph ? ` (${graph.items} rows)` : ""}${graph?.about ? `: ${graph.about}` : ""}`;
  });
  const graphBlock =
    handed.length > 0
      ? [
          "Graphs handed to your tasks. Read and add to them with `lilac graph --graph <name>`, and `add_source` takes `graph`:",
          ...handed,
        ]
      : [];
  return [`You are on these tasks:`, renderTree(own, [member]), ...briefs, ...modes, ...graphBlock].join(
    "\n",
  );
}

/** One task in full: the chain above it, its mode, metric, agents, the tasks below, every report, and the outcome. */
export function renderTask(tasks: readonly TrackedTask[], working: readonly string[], code: string): string {
  const task = tasks.find((other) => other.code === code);
  if (!task) throw new Error(`No task ${code}`);
  const chain: TrackedTask[] = [];
  for (let up = task.parent; up; ) {
    const parent = tasks.find((other) => other.code === up);
    if (!parent) break;
    chain.unshift(parent);
    up = parent.parent;
  }
  const lines = [`${task.kind} ${codeword(task.code)} (${taskStatus(task, working)}): ${task.text}`];
  if (chain.length > 0)
    lines.push(`Part of: ${chain.map((parent) => `${codeword(parent.code)} "${parent.text}"`).join(" > ")}`);
  if (!task.completedAt) lines.push(`Mode: ${KIND_MODE[task.kind]}`);
  if (task.metric) lines.push(`Optimize: ${task.metric}`);
  const brief = renderBrief(task);
  if (brief) lines.push(brief);
  if (task.briefProposal)
    lines.push("A change to the brief is waiting for a person. Work with the brief above.");
  if (task.agents.length > 0) lines.push(`Agents: ${task.agents.join(", ")}`);
  for (const below of tasks.filter((other) => other.parent === code))
    lines.push(
      `Below: ${codeword(below.code)} (${below.kind}, ${taskStatus(below, working)}): ${below.text}`,
    );
  for (const report of task.reports)
    lines.push(`${day(report.at)} ${report.agent ?? "person"}: ${report.text}`);
  if (task.researchReport) {
    const { at, agent, text } = task.researchReport;
    lines.push(`Research report (${day(at)}${agent ? `, ${agent}` : ""}):`, text);
  }
  if (task.completedAt)
    lines.push(`Completed ${day(task.completedAt)}${task.outcome ? `: ${task.outcome}` : ""}`);
  return lines.join("\n");
}

/** The archive: complete tasks nested as they were, with outcomes and every report, so an agent can retrace a decision. */
export function renderArchive(tasks: readonly TrackedTask[]): string {
  const complete = tasks.filter((task) => task.completedAt);
  if (complete.length === 0) return "The archive is empty.";
  const lines: string[] = [];
  for (const { task, depth } of taskTree(complete)) {
    const pad = "  ".repeat(depth);
    const who = task.agents.length > 0 ? `, agents: ${task.agents.join(" ")}` : "";
    lines.push(`${pad}- ${codeword(task.code)} [${task.kind}] ${task.text}`);
    lines.push(`${pad}  ${day(task.createdAt)} to ${day(task.completedAt ?? task.createdAt)}${who}`);
    if (task.metric) lines.push(`${pad}  Optimize: ${task.metric}`);
    if (task.outcome) lines.push(`${pad}  Outcome: ${task.outcome}`);
    // The answer only. The full report is one call away, so the archive stays short.
    if (task.researchReport)
      lines.push(
        `${pad}  Report: ${reportAnswer(task.researchReport.text)} (list_tasks with code ${codeword(task.code)} for the full report)`,
      );
    for (const report of task.reports)
      lines.push(`${pad}  ${day(report.at)} ${report.agent ?? "person"}: ${report.text}`);
  }
  return lines.join("\n");
}
