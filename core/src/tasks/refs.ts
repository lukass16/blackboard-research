import { codeword, type TrackedTask, taskStatus } from "../protocol.js";
import { renderBrief } from "./brief.js";

// `$code` in running text. The lookbehind skips `a$b` and `$$`, so prices and shell text are left alone.
const REFERENCE = /(?<![\w$])\$([a-z][a-z0-9]*(?:-[a-z0-9]+)*)/gi;

/** Codes written as `$code` in `text`, each once, in order, lowercased: `$Login` and `$login` are the same task. Unknown codes are the caller's to drop. */
export function taskCodes(text: string): string[] {
  const codes = new Set<string>();
  for (const match of text.matchAll(REFERENCE)) if (match[1]) codes.add(match[1].toLowerCase());
  return [...codes];
}

/** The details of referenced tasks, as a block put in front of an agent's prompt. `working` names who is running a turn now. */
export function renderTaskContext(tasks: readonly TrackedTask[], working: readonly string[]): string {
  if (tasks.length === 0) return "";
  const lines = tasks.map((task) => {
    const who = task.agents.length > 0 ? `; agents: ${task.agents.join(", ")}` : "";
    const metric = task.metric ? `; optimize: ${task.metric}` : "";
    const latest = task.reports.at(-1);
    const line = `- $${codeword(task.code)} (${task.kind}, ${taskStatus(task, working)}${who}${metric}): ${task.text}${latest ? ` Latest: ${latest.text}` : ""}`;
    return [line, renderBrief(task)].filter(Boolean).join("\n");
  });
  return `Tasks referenced with $ in these messages:\n${lines.join("\n")}`;
}
