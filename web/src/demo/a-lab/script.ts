/**
 * When each thing happens, in ms from the moment its state is entered. Components read their moments from
 * here, so the whole demo can be retimed in one file.
 */

import { STATES, type StateName } from "../machine";
import type { Tone } from "./paper";

export const S = Object.fromEntries(STATES.map((name, index) => [name, index])) as Record<StateName, number>;

export const ANALYZE = {
  message: 0,
  header: 600,
  read: 1200,
  readChip: 1900,
  cut: 3200,
  headline: 3900,
  flight: 4600,
  landed: 5250,
  split: 5800,
  c1: 6400,
  c2: 7200,
  audit: 8400,
  checks: [9500, 10200, 10900, 11600],
  opposite: 12200,
  reading: 14000,
  accept: 15500,
};

export const LAB_AT = { mark: 0, note: 400, verdict: 1700, connect: 2600 };

export const CONNECT = {
  fly: 350,
  neighbors: [900, 1100, 1300, 1500, 1700],
  edges: 1900,
  edgeStep: 260,
  summary: 3200,
  knowledge: 5600,
};

export const KNOWLEDGE = {
  open: 0,
  library: 600,
  alab: 1100,
  edges: 2200,
  edgeStep: 350,
  correction: 5600,
  correctionEdges: 6300,
  pulses: [
    { at: 7700, from: "corr-36", to: "c1", tone: "partial" as Tone, lands: 8100 },
    { at: 8300, from: "corr-novel", to: "c2", tone: "fail" as Tone, lands: 8700 },
    { at: 8900, from: "c2", to: "h1", tone: "fail" as Tone, lands: 9300 },
  ],
  weakest: 9500,
  lens: 10000,
};

/** Order in which A-Lab's links light up once its claims land in the library. */
export const ALAB_EDGE_ORDER = [
  "c1-depend-xrd-model",
  "c2-depend-gnome-2m",
  "arrows-fewer-support-c1",
  "dara-multi-qualify-c1",
  "prx-disorder-conflict-c1",
  "prx-novel-conflict-c2",
  "prx-disorder-conflict-c2",
  "o1-qualify-c2",
  "h1-depend-c2",
];

export const CORRECTION_EDGE_ORDER = [
  "corr-36-qualify-c1",
  "corr-novel-conflict-c2",
  "corr-leak-conflict-c2",
  "leak-294-support-corr-leak",
];

/** A passage lit on the PDF: from which moment, in which tone. */
export type Lit = { passage: string; tone: Tone; state: number; at: number };

export const LIT: Lit[] = [
  { passage: "title", tone: "evidence", state: S.analyze, at: ANALYZE.readChip },
  { passage: "headline", tone: "claim", state: S.analyze, at: ANALYZE.headline },
  { passage: "made", tone: "claim", state: S.analyze, at: ANALYZE.c1 },
  { passage: "new", tone: "claim", state: S.analyze, at: ANALYZE.c2 },
  { passage: "code", tone: "partial", state: S.analyze, at: ANALYZE.checks[0] },
  { passage: "xrd", tone: "partial", state: S.analyze, at: ANALYZE.checks[1] },
  { passage: "simulated", tone: "fail", state: S.analyze, at: ANALYZE.checks[2] },
  { passage: "rietveld", tone: "fail", state: S.analyze, at: ANALYZE.opposite + 500 },
];

/** Where the PDF scrolls to, and which reply anchor links to which passage while it is the newest. */
export type Point = { id: string; passage: string; tone: Tone; state: number; at: number };

export const POINTS: Point[] = [
  { id: "read", passage: "title", tone: "evidence", state: S.analyze, at: ANALYZE.readChip },
  { id: "headline", passage: "headline", tone: "claim", state: S.analyze, at: ANALYZE.headline },
  { id: "c1", passage: "made", tone: "claim", state: S.analyze, at: ANALYZE.c1 },
  { id: "c2", passage: "new", tone: "claim", state: S.analyze, at: ANALYZE.c2 },
  { id: "check-reproducibility", passage: "code", tone: "partial", state: S.analyze, at: ANALYZE.checks[0] },
  { id: "check-data", passage: "xrd", tone: "partial", state: S.analyze, at: ANALYZE.checks[1] },
  { id: "check-metric", passage: "simulated", tone: "fail", state: S.analyze, at: ANALYZE.checks[2] },
  { id: "check-leakage", passage: "new", tone: "partial", state: S.analyze, at: ANALYZE.checks[3] },
  { id: "opposite", passage: "rietveld", tone: "fail", state: S.analyze, at: ANALYZE.opposite + 500 },
  { id: "check-metric", passage: "simulated", tone: "fail", state: S.lab, at: LAB_AT.mark },
];

export const SUMMARY =
  "Two papers question how C1 reads its patterns, and one supports how it planned them. A 2024 critique rejects C2, and your lab's cathode hypothesis rests on it.";
