/**
 * The A-Lab paper as Blackboard reads it: the original 2023 PDF, the passages the reply points at, and the
 * two claims cut from its headline. Every passage is copied from the PDF's own text, so it can be found on
 * its page and drawn as a highlight.
 */

import type { Check } from "../../claims/model";

export const PAPER = {
  title: "An autonomous laboratory for the accelerated synthesis of novel materials",
  authors: "Szymanski, Rendy, Fei, Kumar, He, ... Zeng, Ceder",
  venue: "Nature 624, 86 to 91",
  year: 2023,
  pages: 12,
  doi: "https://doi.org/10.1038/s41586-023-06734-w",
  file: "a-lab-2023.pdf",
  license: "CC BY 4.0",
};

/** Where the PDF is served from. The site build serves the app, and the demo, from `/app/`. */
export const PAPER_URL = `${import.meta.env?.BASE_URL ?? "/"}papers/a-lab-2023.pdf`;

export type Tone = "evidence" | "claim" | "partial" | "fail";

export type Passage = { id: string; page: number; text: string; label: string };

/** Passages on the PDF, in the paper's words (whitespace collapsed, hyphens at line ends joined). */
export const PASSAGES: Passage[] = [
  {
    id: "title",
    page: 1,
    label: "p. 1 · Title",
    text: "An autonomous laboratory for the accelerated synthesis of novel materials",
  },
  {
    id: "headline",
    page: 1,
    label: "p. 1 · Abstract",
    text: "Over 17 days of continuous operation, the A-Lab realized 41 novel compounds from a set of 58 targets",
  },
  {
    id: "made",
    page: 1,
    label: "p. 1 · ¶3",
    text: "Over 17 days of operation, the A-Lab successfully synthesized 41 of 58 target materials that span 33 elements and 41 structural prototypes",
  },
  {
    id: "new",
    page: 1,
    label: "p. 1 · ¶4",
    text: "All target materials considered in this work are new to the lab, that is, not present in the training data for the algorithms it uses to propose synthesis recipes",
  },
  {
    id: "xrd",
    page: 1,
    label: "p. 1 · ¶3",
    text: "The synthesis products are characterized by X-ray diffraction (XRD), with two ML models working together to analyse their patterns",
  },
  {
    id: "simulated",
    page: 2,
    label: "p. 2 · ¶4",
    text: "Because the target materials considered in this work have no experimental reports, their diffraction patterns are simulated from computed structures available in the Materials Project",
  },
  {
    id: "rietveld",
    page: 2,
    label: "p. 2 · ¶4",
    text: "For each sample, the phases identified by ML are confirmed with automated Rietveld refinement",
  },
  {
    id: "code",
    page: 8,
    label: "p. 8 · Code availability",
    text: "The methods for XRD analysis are available at https://github.com/njszym/XRD-AutoAnalyzer",
  },
];

export const passage = (id: string) => {
  const found = PASSAGES.find((item) => item.id === id);
  if (!found) throw new Error(`No passage ${id}`);
  return found;
};

export type ClaimType = "finding" | "method claim" | "generalization" | "novelty claim";

export type DemoClaim = {
  id: string;
  text: string;
  type: ClaimType;
  passage: string;
  fields: [string, string][];
};

export const C1: DemoClaim = {
  id: "c1",
  text: "They made 41 of 58 targets.",
  type: "finding",
  passage: "made",
  fields: [
    ["Targets", "58"],
    ["Measurement", "Powder XRD"],
    ["Design", "Autonomous synthesis"],
  ],
};

export const C2: DemoClaim = {
  id: "c2",
  text: "The targets were new.",
  type: "novelty claim",
  passage: "new",
  fields: [
    ["Targets", "58"],
    ["Measurement", "Powder XRD"],
    ["Compared with", "Computed structures"],
  ],
};

/** The audit of C2: the four checks from demo.md, each with the passage it read. */
export const C2_CHECKS: (Check & { passage?: string; label: string })[] = [
  {
    id: "reproducibility",
    label: "Could another lab rerun this?",
    status: "partial",
    note: "Code is linked. A 2024 critique and a 2026 correction re-examined the paper.",
    passage: "code",
  },
  {
    id: "data",
    label: "Is there enough data?",
    status: "partial",
    note: "Each identification rests on one technique, powder XRD.",
    passage: "xrd",
  },
  {
    id: "metric",
    label: "Does the measurement fit?",
    status: "fail",
    note: "An XRD match can show a phase formed. It cannot show the phase is new to science.",
    passage: "simulated",
  },
  {
    id: "leakage",
    label: "Could test data have reached training?",
    status: "partial",
    note: "The paper says the targets are outside the training data. Overlap is not shown.",
    passage: "new",
  },
];

export const OPPOSITE = {
  text: "Could a known material produce this pattern?",
  control: "Compare each pattern with known phases, including disordered ones, and report the fit.",
  found: "The paper refines against computed structures only.",
  passage: "rietveld",
};

export const LAB = {
  member: "You",
  note: "XRD alone cannot show a phase is new.",
};

/** The claim each passage bears on, and the tone Blackboard gave it. The title and abstract hold both. */
const CLAIM_OF: Record<string, DemoClaim> = {
  made: C1,
  xrd: C1,
  new: C2,
  simulated: C2,
  rietveld: C2,
  code: C2,
};

export const claimOf = (passageId: string): DemoClaim | undefined => CLAIM_OF[passageId];

export const claimTone = (claim: DemoClaim): Tone => (claim === C2 ? "fail" : "partial");
