import type { AgentProposal, ChannelMessage, RosterMember, TraceEvent } from "@lilac/core/protocol";
import { CHANNEL, type ChannelState, USER } from "./channel";

// Theme accents, one per default member. Dev-only: `?preview=1` loads this module, production does not.
const LEAD = "#a89bcc";
const THEORY = "#7f9fcf";
const NUMERICS = "#8fb08f";
const REVIEWER = "#d1b27a";

/** Stand-in roster so the channel layout can be reviewed without a core. */
export const PREVIEW_ROSTER: RosterMember[] = [
  { name: "Lead", role: "Coordinator", harness: "claude-code", color: LEAD, coordinator: true },
  { name: "Theory", role: "Theory", harness: "codex", color: THEORY, coordinator: false },
  { name: "Numerics", role: "Numerics", harness: "claude-code", color: NUMERICS, coordinator: false },
  { name: "Reviewer", role: "Review", harness: "codex", color: REVIEWER, coordinator: false },
];

const ago = Date.now() - 2 * 60 * 60 * 1000;

/** Stand-in transcript. The engine strips `@name`, so the recipient lives on `to`. */
export const PREVIEW_CHANNEL: ChannelState = {
  messages: [
    {
      id: "m1",
      from: USER,
      to: "Lead",
      kind: "say",
      text: "How should we discretize the envelope of the nonlinear oscillator? I want a scheme that stays stable when the amplitude grows, and the prompt should stay in the gutter while this wraps.",
      time: ago,
    },
    {
      id: "m1b",
      from: USER,
      to: "Lead",
      kind: "say",
      text: "hey bud - can you",
      time: ago + 10_000,
    },
    {
      id: "m1c",
      from: USER,
      to: "Lead",
      kind: "say",
      text: "y",
      time: ago + 20_000,
    },
    {
      id: "m2",
      from: "Lead",
      to: "Theory",
      kind: "task",
      text: "derive the stability bound for the semi-implicit step.",
      doneWhen: "the bound is in NOTES.md",
      time: ago + 60_000,
    },
    {
      id: "m3",
      from: "Theory",
      to: "Lead",
      kind: "report",
      text: "The bound holds for a step under 2/γ. I'll put it in NOTES.md.",
      time: ago + 120_000,
    },
    {
      id: "m3a",
      from: "Lead",
      to: USER,
      kind: "status",
      text: "Theory has the bound. Waiting on Numerics.",
      time: ago + 130_000,
    },
    {
      id: "m3b",
      from: "Theory",
      to: USER,
      kind: "say",
      text: "The step stays under 2/γ when the amplitude is the envelope, not the carrier.",
      time: ago + 150_000,
    },
    {
      id: "m4",
      from: USER,
      to: "Numerics",
      kind: "say",
      text: "check that bound on the oscillator.",
      time: ago + 180_000,
    },
    {
      id: "m7",
      from: "Numerics",
      to: USER,
      kind: "say",
      text: "The oscillator stays inside the bound for the steps I tried.",
      time: ago + 190_000,
    },
    {
      id: "m8",
      from: "Reviewer",
      to: USER,
      kind: "say",
      text: "The writeup names the step limit. I would add the amplitude caveat.",
      time: ago + 210_000,
    },
    {
      id: "m6",
      from: "Lead",
      to: "user",
      kind: "say",
      text: "current state.Ready to start!\n\n- keep the step under 2/γ\n- write the **bound** in `NOTES.md`\n\nSee src/experiments/oscillator/runs/2024/final/fit.py and [the note](https://example.com/note).\n\n```\nx = 1\n```",
      time: ago + 240_000,
    },
    {
      id: "m7",
      from: "Lead",
      to: "user",
      kind: "say",
      text: "Started #step-size with Theory. The earlier #branches review is done. PR #175 and the color #e6e6e6 stay plain.",
      time: ago + 244_000,
    },
    // A closed thread (with its summary) and a live one the user has posted in.
    {
      id: "t1",
      from: "Lead",
      to: USER,
      kind: "thread",
      threadStatus: "open",
      thread: "branches",
      text: "unpushed branches review",
      audience: ["Lead", "Numerics", "Reviewer"],
      time: ago + 245_000,
    },
    {
      id: "t2",
      from: "Lead",
      to: "Numerics",
      kind: "say",
      thread: "branches",
      text: "List every unpushed branch and its age.",
      audience: ["Numerics", "Reviewer"],
      time: ago + 246_000,
    },
    {
      id: "t3",
      from: "Numerics",
      to: "Reviewer",
      kind: "say",
      thread: "branches",
      text: "Three branches: `agent/theory`, `agent/numerics`, `agent/review`. Which are stale?",
      time: ago + 250_000,
    },
    {
      id: "t4",
      from: "Reviewer",
      to: "Lead",
      kind: "report",
      thread: "branches",
      text: "`agent/theory` and `agent/review` are stale. Both are merged upstream.",
      time: ago + 260_000,
    },
    {
      id: "t5",
      from: "Lead",
      to: USER,
      kind: "thread",
      threadStatus: "closed",
      thread: "branches",
      text: "Two stale branches (`agent/theory`, `agent/review`), safe to delete. `agent/numerics` is live.",
      time: ago + 270_000,
    },
    {
      id: "t6",
      from: "Lead",
      to: USER,
      kind: "thread",
      threadStatus: "open",
      thread: "step-size",
      text: "step size check",
      audience: ["Lead", "Theory"],
      time: ago + 280_000,
    },
    {
      id: "t7",
      from: "Lead",
      to: "Theory",
      kind: "say",
      thread: "step-size",
      text: "Agree a step size for the oscillator.",
      audience: ["Theory"],
      time: ago + 281_000,
    },
    {
      id: "t8",
      from: USER,
      to: "Theory",
      kind: "say",
      thread: "step-size",
      text: "Keep it under 0.05 if you can.",
      audience: ["Lead", "Theory"],
      time: ago + 285_000,
    },
    {
      id: "t9",
      from: "Theory",
      to: USER,
      kind: "say",
      thread: "step-size",
      text: "0.04 keeps the envelope inside the bound.",
      time: ago + 290_000,
    },
    {
      id: "t10",
      from: CHANNEL,
      to: USER,
      kind: "notice",
      text: "@Numerics joined the thread",
      thread: "step-size",
      invited: ["Numerics"],
      time: ago + 295_000,
    },
    // A generator/critic loop in round 2: Theory drafted, Reviewer asked for a revision, Theory revised.
    {
      id: "l1",
      from: "Lead",
      to: USER,
      kind: "thread",
      threadStatus: "open",
      thread: "bound-writeup",
      text: "Bound writeup",
      audience: ["Theory", "Reviewer"],
      workflow: { kind: "loop", generator: "Theory", critic: "Reviewer", maxRounds: 4 },
      time: ago + 296_000,
    },
    {
      id: "l2",
      from: "Theory",
      to: "Reviewer",
      kind: "say",
      thread: "bound-writeup",
      text: "Draft: the step stays under 2/γ.",
      audience: ["Theory", "Reviewer"],
      time: ago + 297_000,
    },
    {
      id: "l3",
      from: "Reviewer",
      to: "Theory",
      kind: "say",
      thread: "bound-writeup",
      text: "Revise: state the amplitude caveat and cite the derivation.",
      verdict: "revise",
      audience: ["Theory", "Reviewer"],
      time: ago + 298_000,
    },
    {
      id: "l4",
      from: "Theory",
      to: "Reviewer",
      kind: "say",
      thread: "bound-writeup",
      text: "Revised: the step stays under 2/γ for an envelope amplitude below 1.",
      audience: ["Theory", "Reviewer"],
      time: ago + 299_000,
    },
    {
      id: "m5",
      from: CHANNEL,
      to: USER,
      kind: "notice",
      text: "waiting for you",
      time: ago + 300_000,
    },
  ],
  queue: { Numerics: 1 },
};

/**
 * Stand-in trace so the dev preview shows a tool line, a diff, a pending approval,
 * and someone still working. Production never imports this module.
 */
export const PREVIEW_TRACE: TraceEvent[] = [
  { seq: 1, time: ago + 200_000, agent: "Lead", kind: "prompt", text: "where are we" },
  { seq: 1, time: ago + 205_000, agent: "Lead", kind: "model", model: "gpt-5.5", effort: "high" },
  {
    seq: 2,
    time: ago + 210_000,
    agent: "Lead",
    kind: "update",
    update: {
      sessionUpdate: "tool_call",
      toolCallId: "read-fit",
      title: "Read",
      status: "completed",
      rawInput: { path: "src/experiments/oscillator/runs/2024/final/fit.py" },
    },
  },
  {
    seq: 3,
    time: ago + 220_000,
    agent: "Lead",
    kind: "update",
    update: {
      sessionUpdate: "tool_call",
      toolCallId: "edit-notes",
      title: "Edit",
      status: "completed",
      rawInput: { path: "NOTES.md" },
      content: [{ type: "diff", path: "NOTES.md", oldText: "bound\n", newText: "bound\nstep < 2/γ\n" }],
    },
  },
  { seq: 4, time: ago + 230_000, agent: "Lead", kind: "stop", stopReason: "end_turn" },
  { seq: 5, time: ago + 250_000, agent: "Numerics", kind: "prompt", text: "check the oscillator" },
  {
    seq: 5,
    time: ago + 255_000,
    agent: "Numerics",
    kind: "model",
    model: "claude-sonnet-5",
    effort: "medium",
  },
  {
    seq: 6,
    time: ago + 260_000,
    agent: "Numerics",
    kind: "permission",
    id: "perm-fit",
    title: "Bash(python fit.py)",
  },
];

/** `?preview=1&proposal=1`: the coordinator proposes a new agent, and its confirm card waits. */
export const PREVIEW_PROPOSAL_LINE: ChannelMessage = {
  id: "p-line",
  from: "Lead",
  to: "user",
  kind: "say",
  text: "Derivations keep slipping through unchecked. I'd add an agent that checks each step.",
  proposal: "p1",
  time: ago + 300_000,
};

export const PREVIEW_PROPOSALS: AgentProposal[] = [
  {
    id: "p1",
    by: "Lead",
    at: ago + 300_000,
    status: "pending",
    draft: {
      name: "Checker",
      role: "Checks derivations step by step",
      harness: "codex",
      model: "gpt-5.5",
      color: "#ff3dc8",
    },
    skills: ["project/derive-check"],
    graphs: ["papers"],
    reason: PREVIEW_PROPOSAL_LINE.text,
  },
];

const THREAD_TOPICS = [
  "Damping study",
  "Contact-force check",
  "Step size check",
  "Unpushed branches review",
  "Energy drift audit",
  "Mesh refinement sweep",
  "Boundary condition recheck",
  "Reproduce figure 3",
  "Stiff solver comparison",
  "Notation cleanup",
  "Lyapunov exponent estimate",
  "Initial condition scan",
  "Citation check",
  "Timestep convergence",
  "Amplitude caveat",
  "Spectral method trial",
  "Noise floor estimate",
  "Symplectic scheme review",
  "Parameter fit residuals",
  "Related work summary",
];

/**
 * `?preview=1&threads=N`: the channel with exactly N threads, to review the sidebar list at any size.
 * A cycle of states: running now, waiting on you, idle, then three done. Returns the channel and who runs where.
 */
export function previewThreads(count: number): ChannelState {
  const base = PREVIEW_CHANNEL.messages.filter((message) => !message.thread);
  const now = Date.now();
  const running: Record<string, string[]> = {};
  const messages: ChannelMessage[] = [];
  const states = ["active", "waiting", "idle", "done", "done", "done"] as const;
  for (let index = 0; index < count; index += 1) {
    const topic = THREAD_TOPICS[index % THREAD_TOPICS.length] ?? "Thread";
    const id = `${topic.toLowerCase().replace(/[^a-z0-9]+/g, "-")}${index >= THREAD_TOPICS.length ? `-${index}` : ""}`;
    const state = states[index % states.length] ?? "idle";
    const last = now - (index + 1) * 7 * 60_000;
    const line = { thread: id, time: last - 60_000 };
    messages.push(
      {
        id: `${id}-open`,
        from: "Lead",
        to: USER,
        kind: "thread",
        threadStatus: "open",
        thread: id,
        text: topic,
        audience: index % 2 ? ["Lead", "Theory", "Numerics"] : ["Lead", "Numerics", "Reviewer"],
        time: last - 120_000,
      },
      {
        ...line,
        id: `${id}-ask`,
        from: "Lead",
        to: "Numerics",
        kind: "say",
        text: `Start on ${topic.toLowerCase()}.`,
      },
      state === "waiting" || state === "done"
        ? {
            thread: id,
            time: last,
            id: `${id}-say`,
            from: "Numerics",
            to: USER,
            kind: "say",
            text: "Here is what I found. Which way do you want to take it?",
          }
        : { ...line, time: last, id: `${id}-user`, from: USER, to: "Numerics", kind: "say", text: "Go on." },
    );
    if (state === "done")
      messages.push({
        id: `${id}-close`,
        from: "Lead",
        to: USER,
        kind: "thread",
        threadStatus: "closed",
        thread: id,
        text: `Finished ${topic.toLowerCase()}.`,
        time: last + 1000,
      });
    if (state === "active") running[id] = ["Numerics"];
  }
  return { ...PREVIEW_CHANNEL, messages: [...base, ...messages], running };
}
