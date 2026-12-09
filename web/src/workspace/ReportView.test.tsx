import assert from "node:assert/strict";
import { test } from "node:test";
import type { TrackedTask } from "@lilac/core/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { AppContext, type AppData } from "./app-context";
import { ReportView } from "./ReportView";

const report = [
  "## Answer",
  "Raising gamma shrinks the envelope.",
  "## What we found",
  "- The envelope follows the fit in oscillator.py.",
  "## How we tested it",
  "A fit of the peaks for five values of gamma.",
  "## Sources",
  "- oscillator.md",
].join("\n");

const question: TrackedTask = {
  code: "gamma-fit",
  kind: "question",
  text: "How does gamma change the decay?",
  research: "how-does-gamma-change",
  researchReport: { at: Date.UTC(2026, 10, 25), agent: "Theory", text: report },
  agents: ["Theory"],
  createdAt: 0,
  reports: [],
};

/** The report window of `code`, in an app that holds `question` and these research branches. */
const render = (code: string, experimental = false, branches: string[] = []) =>
  renderToStaticMarkup(
    <AppContext
      value={
        {
          tasks: [question],
          runs: [],
          experimental,
          graph: { questions: branches.map((id) => ({ question: { id } })) },
          roster: [],
          talkTo: () => {},
          openReference: () => {},
          openQuestion: () => {},
        } as unknown as AppData
      }
    >
      <ReportView code={code} />
    </AppContext>,
  );

test("a report reads as a document: the codeword, the question, who wrote it, then its sections", () => {
  const html = render("gamma-fit");
  assert.match(html, /Research report · Gamma-Fit/);
  assert.match(html, /<h1>How does gamma change the decay\?<\/h1>/);
  assert.match(html, /class="agent-chip"[^>]*>.*Theory<\/button>/);
  const headings = [...html.matchAll(/<h2><span>([^<]+)<\/span><\/h2>/g)].map((match) => match[1]);
  assert.deepEqual(headings, ["Answer", "What we found", "How we tested it", "Sources"]);
  // A file named in the report opens from it.
  assert.match(html, /<button[^>]*>oscillator\.py<\/button>/);
});

test("the work log is offered next to the report only when its branch exists and Experimental is on", () => {
  assert.equal(render("gamma-fit").includes("Work log"), false);
  assert.equal(render("gamma-fit", true, ["other"]).includes("Work log"), false);
  assert.match(render("gamma-fit", true, ["how-does-gamma-change"]), />Work log</);
});

test("a task without a report, or a codeword that is gone, says so", () => {
  assert.match(render("damping"), /No report for Damping yet\./);
});
