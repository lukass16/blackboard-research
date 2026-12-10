/**
 * The demo is a row of states, each entered by one click. A state's animation is a timeline that starts when
 * the state is entered; everything from earlier states shows at its end frame. Clicking the same control again
 * replays the state: `run` changes, the clock restarts, nothing else moves.
 */

export const STATES = ["ready", "analyze", "lab", "connect", "knowledge", "regroup"] as const;
export type StateName = (typeof STATES)[number];
export const LAST = STATES.length - 1;

export type Demo = { state: number; run: number; knowledge: boolean };

export type Action =
  | { type: "go"; state: number }
  | { type: "next" }
  | { type: "back" }
  | { type: "replay" }
  | { type: "reset" }
  | { type: "toggleKnowledge" };

export const START: Demo = { state: 0, run: 0, knowledge: false };

const clamp = (state: number) => Math.max(0, Math.min(LAST, state));
const knowledgeIndex = STATES.indexOf("knowledge");

/** Entering a state from the Knowledge index on opens the window, since those states live in it. */
function enter(demo: Demo, state: number): Demo {
  const next = clamp(state);
  if (next === demo.state) return { ...demo, run: demo.run + 1 };
  return { state: next, run: demo.run + 1, knowledge: next >= knowledgeIndex ? true : demo.knowledge };
}

export function reduce(demo: Demo, action: Action): Demo {
  switch (action.type) {
    case "go":
      return enter(demo, action.state);
    case "next":
      return demo.state === LAST ? demo : enter(demo, demo.state + 1);
    case "back":
      return demo.state === 0
        ? demo
        : { ...enter(demo, demo.state - 1), knowledge: demo.state - 1 >= knowledgeIndex };
    case "replay":
      return { ...demo, run: demo.run + 1 };
    case "reset":
      return { ...START, run: demo.run + 1 };
    case "toggleKnowledge":
      // The first press after Connect is the step itself; later presses open and close the window.
      if (demo.state === knowledgeIndex - 1) return enter(demo, knowledgeIndex);
      return { ...demo, knowledge: !demo.knowledge };
  }
}

/** `?state=analyze` or `?state=2` opens that state at its end frame's start, for deep links. */
export function stateFromSearch(search: string): number {
  const raw = new URLSearchParams(search).get("state");
  if (!raw) return 0;
  const named = STATES.indexOf(raw as StateName);
  if (named >= 0) return named;
  const number = Number(raw);
  return Number.isInteger(number) ? clamp(number) : 0;
}

/** Where a cue stands: hidden, playing in the current state, or already played in an earlier one. */
export type Cue = "hidden" | "live" | "past";

export function cueAt(current: number, elapsed: number, state: number, at: number): Cue {
  if (current > state) return "past";
  if (current < state) return "hidden";
  return elapsed >= at ? "live" : "hidden";
}

/** 0 to 1 across `[at, at + duration]` of a state's timeline; 1 once the state is past. */
export function progressAt(current: number, elapsed: number, state: number, at: number, duration: number) {
  if (current > state) return 1;
  if (current < state || elapsed < at) return 0;
  return duration <= 0 ? 1 : Math.min(1, (elapsed - at) / duration);
}
