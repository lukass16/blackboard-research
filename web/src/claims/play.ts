/**
 * Playing the recorded A-Lab run. Each beat is one line in the chat and one
 * version of the paper, with the claims drawn as highlights on the real sentences.
 */

import { paperHtml } from "./paper";
import { SEED_FRAMES, SEED_PARAGRAPHS, type SeedFrame } from "./seed";

/** Where the file reader opens the paper. One artefact, updated as the run advances. */
export const PAPER_PATH = "artefacts/a-lab.html";

export type SeedStep = { wait: number; frame: SeedFrame };

/**
 * How long to wait before each beat. Reduced motion keeps only the last one,
 * so the run still finishes and the paper is the full reading.
 */
export function seedSteps(reduceMotion: boolean): SeedStep[] {
  const frames = reduceMotion ? SEED_FRAMES.slice(-1) : SEED_FRAMES;
  let previous = 0;
  return frames.map((frame) => {
    const wait = reduceMotion ? 0 : frame.ms - previous;
    previous = frame.ms;
    return { wait, frame };
  });
}

/** The paper file for this beat: the sentences, the highlights, and the open one. */
export function paperFor(frame: SeedFrame): string {
  return paperHtml(frame.title, [...SEED_PARAGRAPHS], frame.claims, frame.selected);
}
