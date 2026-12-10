/**
 * What Blackboard says in the demo. The first message always reads the paper; after that, each question is
 * matched to one short answer. Every answer is a run of steps, each naming the passages it lit, so the PDF shows
 * where it came from as it goes. The run plays sped up, and says so.
 */

import type { Tone } from "./paper";

export type Lit = { passage: string; tone: Tone };

export type Intent = "read" | "why" | "c1" | "connect" | "mark" | "other";

/** The output card under an answer. */
export type Card = "claims" | "opposite" | "c1" | "graph" | "mark" | "workspace";

/**
 * One working step. It starts by lighting its passages, and the line on screen links `point` (a source in
 * this turn's card, or the working line itself) to `at`, or to the last passage it lit. `reveal` adds a claim,
 * a check, or the verdicts to the card. `ms` is how long the step shows, before the speed-up is undone.
 */
export type Step = {
  label: string;
  ms: number;
  lit?: Lit[];
  point?: string;
  at?: string;
  reveal?: Reveal;
};

/** What a step adds to the claims card. */
export type Reveal = "c1" | "c2" | `check:${string}` | "verdicts";

export type Answer = { steps: Step[]; text: string; card?: Card };

export const DRAFT = "Read this paper. What can we rely on? https://doi.org/10.1038/s41586-023-06734-w";

export const WORKSPACE_URL = "/app/";

/** The demo plays Blackboard's run this many times faster than it took. */
export const SPEED = 10;

/** The pause before the first step, while Blackboard reads the question. */
export const THINK_MS = 700;

export const ANSWERS: Record<Intent, Answer> = {
  read: {
    steps: [
      { label: "Reading a-lab-2023.pdf · 12 pages", ms: 1300, lit: [{ passage: "title", tone: "evidence" }] },
      { label: "Finding the headline claim", ms: 1000, lit: [{ passage: "headline", tone: "claim" }] },
      {
        label: "Cutting C1: what they made",
        ms: 1000,
        lit: [{ passage: "made", tone: "claim" }],
        point: "c1",
        reveal: "c1",
      },
      {
        label: "Cutting C2: that the targets were new",
        ms: 1000,
        lit: [{ passage: "new", tone: "claim" }],
        point: "c2",
        reveal: "c2",
      },
      {
        label: "Checking C2: could another lab rerun this?",
        ms: 950,
        lit: [{ passage: "code", tone: "partial" }],
        point: "check-reproducibility",
        reveal: "check:reproducibility",
      },
      {
        label: "Checking C2: is there enough data?",
        ms: 950,
        lit: [{ passage: "xrd", tone: "partial" }],
        point: "check-data",
        reveal: "check:data",
      },
      {
        label: "Checking C2: does the measurement fit?",
        ms: 1100,
        lit: [{ passage: "simulated", tone: "fail" }],
        point: "check-metric",
        reveal: "check:metric",
      },
      {
        label: "Checking C2: could test data have reached training?",
        ms: 950,
        point: "check-leakage",
        at: "new",
        reveal: "check:leakage",
      },
      {
        label: "Looking for another explanation",
        ms: 1100,
        lit: [{ passage: "rietveld", tone: "fail" }],
      },
      {
        label: "Weighing C1 and C2",
        ms: 900,
        lit: [
          { passage: "made", tone: "partial" },
          { passage: "new", tone: "fail" },
        ],
        point: "c2",
        reveal: "verdicts",
      },
    ],
    text: "The headline holds two claims. Rely on C1 with care. Don't rely on C2 yet: the measurement cannot show the targets were new.",
    card: "claims",
  },
  why: {
    steps: [
      { label: "Reading p. 2 · ¶4", ms: 1000, lit: [{ passage: "rietveld", tone: "fail" }] },
      { label: "Comparing with known phases", ms: 1000, lit: [{ passage: "simulated", tone: "fail" }] },
    ],
    text: "XRD matches a pattern to a structure. Here the reference patterns are simulated from computed structures, so a match shows a phase formed, not that it is new to science.",
    card: "opposite",
  },
  c1: {
    steps: [
      { label: "Reading p. 1 · ¶3", ms: 1000, lit: [{ passage: "xrd", tone: "partial" }] },
      { label: "Checking the 2024 critique", ms: 900, lit: [{ passage: "made", tone: "partial" }] },
    ],
    text: "C1 holds with care. The fits show the targets formed, but each one rests on powder XRD alone, and a 2024 critique re-read the patterns.",
    card: "c1",
  },
  connect: {
    steps: [
      { label: "Searching the lab library · 10 papers", ms: 1100 },
      { label: "Linking C1 and C2 to 7 claims", ms: 1000 },
      { label: "Reading the 2026 correction", ms: 900 },
    ],
    text: "Two papers question how C1 reads its patterns, and one supports how it planned them. The 2026 correction narrows C1 and contests C2, and your lab's cathode hypothesis rests on C2.",
    card: "graph",
  },
  mark: {
    steps: [{ label: "Updating the lab library", ms: 800 }],
    text: "Marked. Your lab doesn't rely on C2, and the note stays with the claim for the next paper that cites it.",
    card: "mark",
  },
  other: {
    steps: [],
    text: "This demo only answers questions about the A-Lab paper. To ask anything, or to send your own paper, open the workspace.",
    card: "workspace",
  },
};

/** How long an answer's run took, in ms, before the speed-up. */
export const workedMs = (answer: Answer) =>
  (THINK_MS + answer.steps.reduce((sum, step) => sum + step.ms, 0)) * SPEED;

/** `1m 52s`, or `48s` under a minute. */
export function clock(ms: number) {
  const seconds = Math.round(ms / 1000);
  const minutes = Math.floor(seconds / 60);
  return minutes ? `${minutes}m ${String(seconds % 60).padStart(2, "0")}s` : `${seconds}s`;
}

/** What the first `shown` steps have added to the card. A finished answer has added everything. */
export function revealed(answer: Answer, shown: number, done: boolean) {
  const steps = done ? answer.steps : answer.steps.slice(0, shown);
  const set = new Set<Reveal>(steps.flatMap((step) => (step.reveal ? [step.reveal] : [])));
  if (done) for (const item of ["c1", "c2", "verdicts"] as const) set.add(item);
  return set;
}

/** Follow-ups offered under the composer, in order, until each has been asked. */
export const SUGGESTIONS: { intent: Intent; label: string }[] = [
  { intent: "why", label: "Why does C2 fail?" },
  { intent: "connect", label: "How do these claims connect?" },
  { intent: "mark", label: "Mark C2: don't rely on it" },
  { intent: "c1", label: "Can we use C1?" },
];

/** Which answer a question gets. Nothing is answered before the paper is read. */
export function intentOf(text: string, read: boolean): Intent {
  if (!read) return "read";
  const asked = text.toLowerCase();
  if (/connect|graph|library|relat|link|other papers|cite/.test(asked)) return "connect";
  if (/\bmark|accept|reject|unreliable|don'?t rely|do not rely|flag/.test(asked)) return "mark";
  if (/\bc1\b|made|41|synthes|use it|first claim/.test(asked)) return "c1";
  if (/why|fail|measure|xrd|\bc2\b|new|novel|explain/.test(asked)) return "why";
  if (/read|paper|claim|rely/.test(asked)) return "read";
  return "other";
}
