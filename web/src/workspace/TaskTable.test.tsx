import assert from "node:assert/strict";
import { test } from "node:test";
import type { TrackedTask, TrackedTaskProposal } from "@lilac/core/protocol";
import { isValidElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Core } from "../core";
import { AppContext, type AppData } from "./app-context";
import { TaskAgents } from "./TaskAgents";
import { TaskDetail, TaskTable } from "./TaskTable";

const task = (code: string, patch: Partial<TrackedTask> = {}): TrackedTask => ({
  code,
  kind: "goal",
  text: `Text of ${code}`,
  agents: [],
  createdAt: 0,
  reports: [],
  ...patch,
});

const tasks = [
  task("ship", { text: "Ship the first release", metric: "time to install", agents: ["Theory"] }),
  task("site", {
    kind: "question",
    text: "Which host is fastest?",
    parent: "ship",
    reports: [{ at: 1, agent: "Theory", text: "Tried a static site." }],
  }),
  task("docs", { text: "Make the docs complete", completedAt: Date.UTC(2026, 10, 20), outcome: "Done" }),
];

/** The table inside an app with a Theory agent that is working now, and no core, so it is read-only. */
const render = (archive: boolean, shown = tasks, proposals: TrackedTaskProposal[] = [], core?: Core) =>
  renderToStaticMarkup(
    <AppContext
      value={
        {
          core,
          tasks: shown,
          proposals,
          roster: [
            { name: "Theory", role: "Theory", harness: "claude-code", color: "#8eb4d4", coordinator: false },
          ],
          activities: [{ agent: "Theory" }],
          talkTo: () => {},
        } as unknown as AppData
      }
    >
      <TaskTable archive={archive} onArchive={() => {}} />
    </AppContext>,
  );

test("open tasks nest under their parent, with the kind mark, metric, and latest report", () => {
  const html = render(false);
  assert.match(html, /Tasks/);
  assert.match(html, /Archive \(1\)/);
  assert.match(html, /aria-label="Goal"[^>]*><svg viewBox="0 0 16 16" aria-hidden="true"><rect /);
  assert.match(html, /aria-label="Question"[^>]*><svg viewBox="0 0 16 16" aria-hidden="true"><path /);
  // The codeword leads the row, read with capitals.
  assert.match(html, /<span class="task-code">Ship<\/span><span>Ship the first release<\/span>/);
  assert.match(html, /Optimize: time to install/);
  assert.match(html, /Tried a static site\./);
  assert.match(html, /<div style="padding-left:0">/);
  assert.match(html, /<div style="padding-left:18px">/);
  assert.equal(html.includes("Make the docs complete"), false);
});

test("an agent on a task shows as a chip in its roster color, and the task is active while it works", () => {
  const html = render(false);
  assert.match(html, /class="agent-chip" style="--agent-color:var\(--agent-sky\)"/);
  assert.match(html, /class="task-status active"/);
});

test("the archive lists complete tasks with their status, and not the open ones", () => {
  const html = render(true);
  assert.match(html, /<h2>Archive/);
  assert.match(html, /Make the docs complete/);
  assert.match(html, /class="task-status complete"/);
  assert.match(html, />Back</);
  assert.equal(html.includes("Ship the first release"), false);
});

test("an empty table says so", () => {
  assert.match(render(false, []), /No tasks yet\./);
  assert.match(render(true, [tasks[0] as TrackedTask]), /Nothing is complete yet\./);
});

const proposals: TrackedTaskProposal[] = [
  {
    id: "p1",
    at: 1,
    by: "Theory",
    type: "new",
    kind: "goal",
    code: "hosts",
    text: "Compare two static hosts",
    parent: "ship",
    metric: "cost per month",
  },
  { id: "p2", at: 2, by: "Theory", type: "done", code: "ship", outcome: "The release is out." },
];
const core = { call: async () => null } as unknown as Core;

test("a new proposal is a tinted row under its parent, with who suggested it, Accept, and Dismiss", () => {
  const html = render(false, tasks, proposals, core);
  const row = html.slice(html.indexOf('class="task-row task-proposal"'));
  assert.match(row, /<div style="padding-left:18px"><div class="task-proposal-text">/);
  assert.match(row, /<span class="task-code">Hosts<\/span><span>Compare two static hosts<\/span>/);
  assert.match(row, /Optimize: cost per month/);
  assert.match(row, /suggested by<\/span><button type="button" class="agent-chip"/);
  assert.match(row, /<button type="button" class="task-accept">Accept<\/button>/);
  assert.match(row, /<button type="button" class="task-dismiss">Dismiss<\/button>/);
  // It sits after the last row under its parent, so after the question and before nothing else open.
  assert.ok(html.indexOf("Which host is fastest?") < html.indexOf("Compare two static hosts"));
});

test("a done proposal marks its task's row with Done?, and the header counts what waits", () => {
  const html = render(false, tasks, proposals, core);
  assert.match(html, /<span class="task-done-pill">Done\?<\/span>/);
  assert.match(html, /<span class="task-review">2 to review<\/span>/);
  assert.equal(html.split("Done?").length, 2);
});

test("without a core the suggestions show but cannot be decided, and the archive hides them", () => {
  const readOnly = render(false, tasks, proposals);
  assert.match(readOnly, /Compare two static hosts/);
  assert.equal(readOnly.includes("Accept"), false);
  const archive = render(true, tasks, proposals, core);
  assert.equal(archive.includes("to review"), false);
  assert.equal(archive.includes("Compare two static hosts"), false);
  assert.equal(archive.includes("Done?"), false);
});

test("the open row lets a person take an agent off and offers the members not on the task yet", () => {
  const roster = [
    { name: "Theory", role: "Theory", harness: "claude-code", color: "#8eb4d4", coordinator: false },
    { name: "Numerics", role: "Numerics", harness: "claude-code", color: "#9cbe9a", coordinator: false },
  ];
  const show = (agents: string[]) =>
    renderToStaticMarkup(
      <AppContext value={{ roster, talkTo: () => {} } as unknown as AppData}>
        <TaskAgents task={task("ship", { agents })} act={() => {}} />
      </AppContext>,
    );
  const some = show(["Theory"]);
  assert.match(some, /aria-label="Take Theory off"/);
  assert.match(some, />Add agent</);
  const all = show(["Theory", "Numerics"]);
  assert.match(all, /aria-label="Take Numerics off"/);
  assert.equal(all.includes("Add agent"), false);
});

/** The open row of `shown`, inside an app that is (or is not) experimental and has these research branches. */
function renderDetail(shown: TrackedTask, experimental: boolean, branches: string[], opened: string[] = []) {
  const graph = { questions: branches.map((id) => ({ question: { id } })) };
  const detail = (
    <TaskDetail
      task={shown}
      archive={false}
      below={[]}
      hasBelow={false}
      act={() => {}}
      onAdd={() => {}}
      onEdit={() => {}}
      onCancel={() => {}}
    />
  );
  // Inside one render, so the detail's hooks work when the walk calls it to find a button.
  function Open() {
    clickText(detail, "Work log");
    return detail;
  }
  return renderToStaticMarkup(
    <AppContext
      value={
        {
          core,
          experimental,
          graph,
          roster: [],
          talkTo: () => {},
          openQuestion: (id: string) => opened.push(id),
        } as unknown as AppData
      }
    >
      <Open />
    </AppContext>,
  );
}

function clickText(node: ReactNode, label: string) {
  if (Array.isArray(node)) {
    for (const child of node) clickText(child, label);
    return;
  }
  if (!isValidElement(node)) return;
  const props = node.props as { onClick?: () => void; children?: ReactNode };
  if (props.children === label) props.onClick?.();
  const type = node.type;
  const rendered =
    typeof type === "function" ? (type as (next: typeof props) => ReactNode)(props) : props.children;
  clickText(rendered, label);
}

// A question whose work log was named before it had a codeword.
const researched = task("damping", {
  kind: "question",
  text: "How does damping shape the envelope?",
  research: "how-does-damping-shape",
});

test("a question with a research branch offers a Work log button in its open row, when experimental is on", () => {
  const opened: string[] = [];
  const html = renderDetail(researched, true, ["how-does-damping-shape"], opened);
  assert.match(html, /<button type="button">Work log<\/button>/);
  // Clicking it opens the question's window, by its research id and not its codeword.
  assert.deepEqual(opened, ["how-does-damping-shape"]);
  // The other actions stay as they were.
  assert.match(html, />Add below</);
});

test("no Work log without experimental, without a branch, or on a goal", () => {
  assert.equal(renderDetail(researched, false, ["how-does-damping-shape"]).includes("Work log"), false);
  assert.equal(renderDetail(researched, true, ["other"]).includes("Work log"), false);
  assert.equal(renderDetail(task("damping"), true, ["damping"]).includes("Work log"), false);
});

test("a question with a research report shows a Report pill, open or in the archive, and a goal never does", () => {
  const researchReport = { at: 1, agent: "Theory", text: "## Answer\nA static host." };
  const pill = /<button type="button" class="task-report-pill">Report<\/button>/g;
  const open = tasks.map((entry) => (entry.code === "site" ? { ...entry, researchReport } : entry));
  assert.equal(render(false, open).match(pill)?.length, 1);
  assert.equal(render(false).match(pill), null);
  const archived = [task("old", { kind: "question", text: "Which host?", completedAt: 5, researchReport })];
  assert.equal(render(true, archived).match(pill)?.length, 1);
});

const BRIEF = [
  "## Goal\nFind how gamma shapes the decay.",
  "## Done looks like\nA fit for five values.",
  "## Out of scope\nNoise.",
  "## Known so far\nNothing.",
  "## Watch for\nAliasing.",
].join("\n\n");

test("a task with a brief shows a quiet Brief pill, and Brief? while an agent's change waits", () => {
  const brief = { at: 1, text: BRIEF };
  const accepted = [task("fit", { brief })];
  assert.match(render(false, accepted), /<button type="button" class="task-brief-pill">Brief<\/button>/);
  const waiting = [task("fit", { brief, briefProposal: { ...brief, by: "Theory", why: "Scope grew" } })];
  assert.match(render(false, waiting), /<button type="button" class="task-done-pill">Brief\?<\/button>/);
  assert.equal(render(false).includes("Brief"), false);
});

test("a suggested task folds its brief under it", () => {
  const withBrief: TrackedTaskProposal[] = [
    {
      id: "p3",
      at: 1,
      by: "Theory",
      type: "new",
      kind: "question",
      code: "fit",
      text: "Fit gamma",
      brief: BRIEF,
    },
  ];
  const html = render(false, tasks, withBrief, core);
  assert.match(html, /<details class="task-brief"><summary>Brief<\/summary>/);
  assert.match(html, /<h2>Watch for<\/h2>/);
  assert.equal(render(false, tasks, proposals, core).includes("task-brief"), false);
});

test("the open row always offers Brief, so a person can write the first one", () => {
  assert.match(renderDetail(task("fit"), false, []), /<button type="button">Brief<\/button>/);
});
