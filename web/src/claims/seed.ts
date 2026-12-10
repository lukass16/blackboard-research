/**
 * The recorded A-Lab run. Enter on the seeded link plays these frames.
 * The excerpts are the paper's sentences. The timings are the demo, compressed.
 */

import { applyLab, type Check, type Claim } from "./model";

export const SEED_DRAFT = "https://doi.org/10.1038/s41586-023-06734-w";

/** The one reply after the run's steps. The paper beside it carries the claims. */
export const SEED_REPLY =
  "The headline holds two claims. The 2026 correction narrows the first and drops the second: the measurement cannot show the targets were new.";

const TITLE = "An autonomous laboratory for the accelerated synthesis of inorganic materials";

const SEED_URLS = [
  SEED_DRAFT,
  "https://www.nature.com/articles/s41586-023-06734-w",
  "https://bartel.cems.umn.edu/sites/bartel.cems.umn.edu/files/2024-03/szymanski.ceder_2023-nature.pdf",
];

const SYNTH =
  "Over 17 days of operation, the A-Lab successfully synthesized 36 of 57 target materials that span 33 elements and 40 structural prototypes.";

const NOVEL =
  "All target materials considered in this work are new to the lab, that is, not present in the training data for the algorithms it uses to propose synthesis recipes.";

const XRD =
  "The synthesis products are characterized by X-ray diffraction (XRD), with two ML models working together to analyse their patterns.";

export const SEED_PARAGRAPHS = [
  `To close the gap between the rates of computational screening and experimental realization of novel materials, we introduce the A-Lab, an autonomous laboratory for the solid-state synthesis of inorganic powders. ${SYNTH}`,
  NOVEL,
  XRD,
  "Our manual analysis confirms that in each of the 36 successes, a satisfactory fit to the experimental diffraction pattern can be obtained only when the target is included in refinement.",
];

const silent = (id: Check["id"]): Check => ({ id, status: "not reported", note: "" });

const made: Claim = {
  id: "c1",
  text: "They made the target materials.",
  excerpt: SYNTH,
  locator: "Abstract",
  checks: [
    silent("reproducibility"),
    { id: "data", status: "pass", note: "36 of 57 targets.", evidence: SYNTH },
    { id: "metric", status: "pass", note: "XRD can support that a phase formed." },
    silent("leakage"),
  ],
};

const novelBare: Claim = {
  id: "c2",
  text: "The targets were new.",
  excerpt: NOVEL,
  locator: "¶2",
  checks: [silent("reproducibility"), silent("data"), silent("metric"), silent("leakage")],
};

const novelAudited: Claim = {
  ...novelBare,
  checks: [
    {
      id: "reproducibility",
      status: "partial",
      note: "A 2024 critique and a 2026 correction both re-examined it.",
    },
    { id: "data", status: "partial", note: "Each identification uses powder XRD.", evidence: XRD },
    { id: "metric", status: "fail", note: "An XRD match cannot show the phase is new.", evidence: NOVEL },
    {
      id: "leakage",
      status: "partial",
      note: "The correction removed one compound that was in the training data.",
      evidence: NOVEL,
    },
  ],
  opposite: {
    text: "A known material could make this pattern.",
    control: "Compare it with known phases.",
    open: true,
  },
};

const accepted = applyLab(novelAudited, "accept", "XRD cannot show it is new.");
const narrowed: Claim = { ...made, text: "They made 36 of 57 targets." };
const dropped: Claim = { ...accepted, aside: "The 2026 correction drops this." };

const accuracy: Claim = {
  id: "acc",
  text: "The model is 95% accurate.",
  excerpt: "The demo gives no passage for this example.",
  locator: "Slide 10",
  checks: [
    silent("reproducibility"),
    silent("data"),
    { id: "metric", status: "partial", note: "A single accuracy number does not show what was learned." },
    silent("leakage"),
  ],
  opposite: {
    text: "The model may just predict the common answer.",
    control: "A baseline that always gives the majority answer.",
    open: true,
  },
};

export type SeedFrame = {
  ms: number;
  title: string;
  /** One short line in the chat. */
  line: string;
  claims: Claim[];
  selected?: string;
  lens?: string;
};

/** The six beats, faster than asking a model. */
export const SEED_FRAMES: SeedFrame[] = [
  { ms: 0, title: TITLE, line: "Opening the paper.", claims: [] },
  { ms: 700, title: TITLE, line: "Cut into claims.", claims: [made], selected: "c1" },
  { ms: 1400, title: TITLE, line: "The headline splits in two.", claims: [made, novelBare], selected: "c2" },
  {
    ms: 2600,
    title: TITLE,
    line: "First reading of the novelty claim.",
    claims: [made, novelAudited],
    selected: "c2",
  },
  {
    ms: 4200,
    title: TITLE,
    line: "Lab: don't rely on the novelty claim.",
    claims: [made, accepted],
    selected: "c2",
  },
  {
    ms: 5800,
    title: TITLE,
    line: "The correction narrows the first and drops the second.",
    claims: [narrowed, dropped],
    selected: "c2",
  },
  {
    ms: 7400,
    title: TITLE,
    line: "Grouped by method.",
    claims: [narrowed, dropped, accuracy],
    selected: "acc",
    lens: "Methods",
  },
];

/** The frame that should be on screen at `ms`. */
export function frameAt(ms: number): SeedFrame {
  return [...SEED_FRAMES].reverse().find((frame) => frame.ms <= ms) ?? SEED_FRAMES[0];
}

/** Lines the chat has spoken by this moment, the person's link first. */
export function linesAt(ms: number, draft = SEED_DRAFT): string[] {
  const spoken = SEED_FRAMES.filter((frame) => frame.ms <= ms).map((frame) => frame.line);
  return [draft.trim(), ...spoken];
}

/** Enter plays the recording when the box still holds the A-Lab paper and nothing else. */
export function isSeedDraft(text: string): boolean {
  const trimmed = text.trim();
  const links = trimmed.match(/https?:\/\/\S+/g) ?? [];
  if (!links.length) return false;
  const known = links.every((link) => SEED_URLS.some((url) => link.startsWith(url)));
  const rest = trimmed.replace(/https?:\/\/\S+/g, "").trim();
  return known && rest.length === 0;
}
