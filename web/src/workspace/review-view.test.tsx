import assert from "node:assert/strict";
import { test } from "node:test";
import { foldThreads } from "@lilac/core/channel-threads";
import type { ChannelMessage, RosterMember, TrackedTask } from "@lilac/core/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { AppContext, type AppData } from "./app-context";
import { ReportView } from "./ReportView";
import { countEvidence } from "./ReviewStrip";
import { ThreadHeader } from "./ThreadHeader";
import { sweepRound, sweepSteps } from "./thread-loop";

const members: RosterMember[] = [
  { name: "Lead", role: "lead", harness: "claude-code", color: "#a89bcc", coordinator: true },
];

// A sweep thread on `damping` with two readers, then the lines given.
function sweep(...lines: Array<Partial<ChannelMessage>>): ChannelMessage[] {
  const base = { thread: "damping", to: "user", time: 1 } as const;
  return [
    {
      ...base,
      id: "o",
      from: "Lead",
      kind: "thread",
      threadStatus: "open",
      text: "Damping sweep",
      audience: ["Ann", "Bo", "Writer", "Checker", "Critic"],
      workflow: {
        kind: "sweep",
        readers: ["Ann", "Bo"],
        writer: "Writer",
        checker: "Checker",
        critic: "Critic",
        maxRounds: 3,
      },
      task: "damping",
    },
    ...lines.map((line, index) => ({ ...base, id: `x${index}`, kind: "say" as const, text: "ok", ...line })),
  ] as ChannelMessage[];
}

const only = (lines: ChannelMessage[]) => {
  const [thread] = foldThreads(lines);
  assert.ok(thread);
  return thread;
};
const labels = (lines: ChannelMessage[]) =>
  sweepSteps(only(lines))?.map((step) => `${step.label}:${step.state}`);

test("the stages read Read 2/2, Write, Check, Critic, with the current one marked", () => {
  assert.deepEqual(labels(sweep()), ["Read 0/2:now", "Write:next", "Check:next", "Critic:next"]);
  assert.deepEqual(labels(sweep({ from: "Bo" })), [
    "Read 1/2:now",
    "Write:next",
    "Check:next",
    "Critic:next",
  ]);
  assert.deepEqual(labels(sweep({ from: "Ann" }, { from: "Bo" })), [
    "Read 2/2:done",
    "Write:now",
    "Check:next",
    "Critic:next",
  ]);
  const written = sweep(
    { from: "Ann" },
    { from: "Bo" },
    { from: "Writer" },
    { from: "Checker", verdict: "approve" },
  );
  assert.deepEqual(labels(written), ["Read 2/2:done", "Write:done", "Check:done", "Critic:now"]);
  assert.equal(sweepRound(only(written)), "round 1 of 3");
  const approved = [...written, { ...written[1], id: "z", from: "Critic", verdict: "approve" as const }];
  assert.deepEqual(labels(approved as ChannelMessage[]), [
    "Read 2/2:done",
    "Write:done",
    "Check:done",
    "Critic:done",
  ]);
  assert.equal(sweepRound(only(approved as ChannelMessage[])), "approved in round 1");
});

test("a revise starts the next round, and the header shows the stages and Stop", () => {
  const revised = sweep(
    { from: "Ann" },
    { from: "Bo" },
    { from: "Writer" },
    { from: "Checker", verdict: "revise" },
  );
  assert.equal(sweepRound(only(revised)), "round 2 of 3");
  const html = renderToStaticMarkup(
    <ThreadHeader
      thread={only(revised)}
      members={members}
      onBack={() => {}}
      onStop={() => {}}
      onContinue={() => {}}
    />,
  );
  assert.match(html, /aria-label="Sweep stages"/);
  assert.match(html, /data-state="now" aria-current="step">Write</);
  assert.match(html, /round 2 of 3/);
  assert.match(html, />Stop</);
});

const REPORT = "## Answer\nRaising gamma shrinks the envelope.";
const question: TrackedTask = {
  code: "gamma-fit",
  kind: "question",
  text: "How does gamma change the decay?",
  researchReport: { at: 5, agent: "Theory", text: REPORT },
  agents: ["Theory"],
  createdAt: 0,
  reports: [],
};

const render = (task: TrackedTask) =>
  renderToStaticMarkup(
    <AppContext
      value={
        {
          tasks: [task],
          runs: [],
          experimental: false,
          graph: { questions: [] },
          roster: [],
          talkTo: () => {},
          openReference: () => {},
          openQuestion: () => {},
        } as unknown as AppData
      }
    >
      <ReportView code={task.code} />
    </AppContext>,
  );

test("a report with no verdict reads Not reviewed, and one with verdicts shows the model", () => {
  assert.match(render(question), /Not reviewed/);
  const reviewed = render({
    ...question,
    review: {
      check: { at: 6, by: "Checker", model: "sonnet", verdict: "approve", text: "Every quote is found." },
      critic: { at: 7, by: "Critic", model: "gpt-5", verdict: "revise", text: "It skips the brief's scope." },
    },
  });
  assert.equal(reviewed.includes("Not reviewed"), false);
  assert.match(
    reviewed,
    /data-verdict="approve"[^>]*><span class="review-role">Checker<\/span><span class="review-word">approved<\/span><span class="review-by">sonnet</,
  );
  assert.match(
    reviewed,
    /data-verdict="revise"[^>]*><span class="review-role">Critic<\/span><span class="review-word">revise<\/span><span class="review-by">gpt-5</,
  );
  // The reasons stay folded until a chip is opened.
  assert.equal(reviewed.includes("It skips the brief"), false);
});

test("the checker's counts are the items checked, the hard failures and the warnings", () => {
  assert.deepEqual(
    countEvidence([
      { kind: "source", state: "ok", subject: "a2019" },
      { kind: "quote", state: "fail", subject: "x", detail: "not found" },
      { kind: "link", state: "warn", subject: "http://x" },
      { kind: "number", state: "warn", subject: "3" },
    ]),
    { checked: 4, fail: 1, warn: 2 },
  );
});
