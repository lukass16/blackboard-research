import { type AgentSpec, echoAgent } from "../agents/registry.js";
import type { Trace } from "../trace.js";

/**
 * Demo mode (`LILAC_DEMO=1`): the agent window filled with canned activity, at $0.
 * Every agent is the built-in echo agent, so typing still works but nothing calls a model.
 */

export const isDemo = process.env.LILAC_DEMO === "1";

/** Two named agents that both run the echo agent, so `@lead` and `@helper` can each be talked to. */
export const demoAgents: Record<string, AgentSpec> = { lead: echoAgent, helper: echoAgent };

/** The canned run: it prints a short training log and exits, so the run list has something real. */
export const DEMO_RUN = {
  name: "xpm-trace-loss",
  command:
    "printf 'step 100  trace_fidelity 61.2\\nstep 300  trace_fidelity 79.4\\nstep 600  trace_fidelity 86.0\\nstep 1000 trace_fidelity 88.55\\n'",
};

/** Replay one believable session: the lead agent works, delegates a check to the helper, writes a note. */
export function seedDemoTrace(trace: Trace) {
  const say = (agent: string, text: string) =>
    trace.record({
      agent,
      kind: "update",
      update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text } },
    });

  trace.record({
    agent: "lead",
    kind: "prompt",
    text: "Can the fiber trap act as a 2-mode identity on the coarse CPU grid? Run the trace loss and write it up.",
  });
  say("lead", "I opened the question and a task, then ran the trainer as run xpm-trace-loss. ");
  say("lead", "I am handing the number check to @helper.");
  trace.record({
    agent: "lead",
    kind: "update",
    update: {
      sessionUpdate: "tool_call",
      toolCallId: "t1",
      title: "Run xpm-trace-loss",
      status: "completed",
    },
  });
  trace.record({
    agent: "lead",
    kind: "delegate",
    to: "helper",
    task: "Read summary.json from run xpm-trace-loss and report trace fidelity in percent.",
  });
  trace.record({
    agent: "helper",
    kind: "prompt",
    text: "Read summary.json from run xpm-trace-loss and report trace fidelity in percent.",
  });
  say(
    "helper",
    "best_eval_trace_fidelity is 88.55%, with a 30 degree phase gap between the two diagonal entries.",
  );
  trace.record({ agent: "helper", kind: "stop", stopReason: "end_turn" });
  say(
    "lead",
    "\n\nThe trap reaches 88.55% trace fidelity; relative phase is the limit (finding:the-trap-achieves-88-55-trace-fidelity-on-the-2-mode-identit). I wrote identity-2mode.md and the log is in xpm-trace-loss. Background: source:haus1996solitons.",
  );
  trace.record({ agent: "lead", kind: "stop", stopReason: "end_turn" });

  // A second, still-open turn so the sidebar status card shows live work.
  trace.record({
    agent: "lead",
    kind: "prompt",
    text: "Repeat with the hg loss and add it next to the trace run.",
  });
  say("lead", "Starting the hg-loss run now…");
}
