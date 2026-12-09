import type { TrackedTaskKind } from "../protocol.js";

/**
 * How an agent works on a task of each kind. A goal is work to do. A question is research, and its output
 * is a report a person reads. One line each, shown with the agent's own tasks.
 */
export const KIND_MODE: Record<TrackedTaskKind, string> = {
  goal: "A goal means do the work: build it, check it against the metric, and report progress.",
  question:
    "A question means research, not implementation: gather sources, design and run tests, then write the report with write_report. The lilac-tasks skill says how.",
};

/** The parts every research report has, in this order, each as a `## ` heading. Others may follow. */
export const REPORT_SECTIONS = ["Answer", "What we found", "How we tested it", "Sources"];
const REPORT_MAX = 20_000;

/** A research report as it is stored: Markdown with every section there, in order, and none of them empty. */
export function checkReport(input: string): string {
  const text = input.trim();
  if (text.length > REPORT_MAX) throw new Error(`A report is at most ${REPORT_MAX} characters`);
  // Each part is a heading line, then the text under it up to the next `## ` heading.
  const parts = text
    .split(/^## +/m)
    .slice(1)
    .map((part) => {
      const [heading = "", ...body] = part.split("\n");
      return { heading: heading.trim(), body: body.join("\n").trim() };
    });
  const required = parts.filter((part) => REPORT_SECTIONS.includes(part.heading));
  if (required.map((part) => part.heading).join("\n") !== REPORT_SECTIONS.join("\n"))
    throw new Error(
      `A report has these sections in this order, each as a "## " heading: ${REPORT_SECTIONS.join(", ")}.`,
    );
  const empty = required.find((part) => !part.body);
  if (empty) throw new Error(`The section "${empty.heading}" is empty`);
  return text;
}

/** The answer of a report on one line: what is under `## Answer`. */
export function reportAnswer(report: string): string {
  const answer = report.split(/^## +/m).find((part) => part.startsWith("Answer\n")) ?? "";
  return answer.slice("Answer\n".length).replace(/\s+/g, " ").trim();
}
