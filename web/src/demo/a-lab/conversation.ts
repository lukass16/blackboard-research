/**
 * What Blackboard says in the demo. The first message always reads the paper; after that, each question is
 * matched to one short answer. Every answer names the passages it lit, so the PDF shows where it came from.
 */

import type { Tone } from "./paper";

export type Lit = { passage: string; tone: Tone };

export type Intent = "read" | "why" | "c1" | "connect" | "mark" | "other";

/** The output card under an answer. */
export type Card = "claims" | "opposite" | "c1" | "graph" | "mark" | "workspace";

/** One tool line while Blackboard works. Its passages light as it finishes. */
export type Step = { label: string; lit?: Lit[] };

export type Answer = { steps: Step[]; text: string; card?: Card; lit?: Lit[] };

export const DRAFT = "Read this paper. What can we rely on? https://doi.org/10.1038/s41586-023-06734-w";

export const WORKSPACE_URL = "/app/";

export const ANSWERS: Record<Intent, Answer> = {
  read: {
    steps: [
      { label: "Read(a-lab-2023.pdf)", lit: [{ passage: "title", tone: "evidence" }] },
      {
        label: "Cut the headline into 2 claims",
        lit: [
          { passage: "made", tone: "claim" },
          { passage: "new", tone: "claim" },
        ],
      },
      {
        label: "Check C2 against 4 questions",
        lit: [
          { passage: "code", tone: "partial" },
          { passage: "xrd", tone: "partial" },
          { passage: "simulated", tone: "fail" },
        ],
      },
    ],
    text: "The headline holds two claims. Rely on C1 with care. Don't rely on C2 yet: the measurement cannot show the targets were new.",
    card: "claims",
    lit: [
      { passage: "made", tone: "partial" },
      { passage: "new", tone: "fail" },
    ],
  },
  why: {
    steps: [{ label: "Read(p. 2 · ¶4)", lit: [{ passage: "rietveld", tone: "fail" }] }],
    text: "XRD matches a pattern to a structure. Here the reference patterns are simulated from computed structures, so a match shows a phase formed, not that it is new to science.",
    card: "opposite",
    lit: [{ passage: "simulated", tone: "fail" }],
  },
  c1: {
    steps: [{ label: "Read(p. 1 · ¶3)", lit: [{ passage: "xrd", tone: "partial" }] }],
    text: "C1 holds with care. The fits show the targets formed, but each one rests on powder XRD alone, and a 2024 critique re-read the patterns.",
    card: "c1",
    lit: [{ passage: "made", tone: "partial" }],
  },
  connect: {
    steps: [{ label: "Search(lab library)" }, { label: "Found 5 papers and 1 lab note" }],
    text: "Two papers question how C1 reads its patterns, and one supports how it planned them. A 2024 critique rejects C2, and your lab's cathode hypothesis rests on it.",
    card: "graph",
  },
  mark: {
    steps: [{ label: "Update(lab library)" }],
    text: "Marked. Your lab doesn't rely on C2, and the note stays with the claim for the next paper that cites it.",
    card: "mark",
  },
  other: {
    steps: [],
    text: "This demo only answers questions about the A-Lab paper. To ask anything, or to send your own paper, open the workspace.",
    card: "workspace",
  },
};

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
