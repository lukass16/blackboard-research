/**
 * A rough ASD-STE100 score for tests and `lilac ste-check`.
 * It counts long sentences, a passive-voice guess, and a short list of words to avoid.
 * It is not the ASD-STE100 dictionary, and it does not certify compliance.
 */

/** Words that read as odd AI diction. Match the list in `core/skills/asd-ste100/SKILL.md`. */
export const STE_BANNED = [
  "rung",
  "ledger",
  "ack",
  "anchor",
  "delve",
  "leverage",
  "tapestry",
  "unlock",
  "foster",
  "utilize",
] as const;

/** Procedural STE keeps a sentence to about this many words. */
export const STE_MAX_WORDS = 20;

export type SteHit = { word: string; count: number };

export type SteReport = {
  score: number;
  threshold: number;
  pass: boolean;
  sentences: number;
  long: number;
  passive: number;
  banned: SteHit[];
};

const USAGE = "usage: lilac ste-check [--threshold 0-100] [file...]";

// "is opened", "was made". A rough guess: a form of be plus a participle.
const PASSIVE =
  /\b(?:am|is|are|was|were|be|been|being)\s+(?:\w+ed|written|shown|given|known|seen|found|taken|made|done|built|sent|kept|held|left|set|put|read|led|fed|paid|told|taught|caught|bought|brought|thought|meant|understood|drawn|driven|chosen|broken|spoken|stolen|fallen|grown|flown|worn|torn|borne|begun|drunk|sung|rung|bound)\b/i;

/** Code is not prose. A banned word inside a span is a mention, not a use. */
function proseOnly(text: string): string {
  return text.replace(/```[\s\S]*?```/g, "\n").replace(/`[^`\n]*`/g, " ");
}

function wordCount(sentence: string): number {
  return sentence.match(/[A-Za-z0-9]+(?:[-'][A-Za-z0-9]+)*/g)?.length ?? 0;
}

function sentencesOf(text: string): string[] {
  const sentences: string[] = [];
  for (const raw of text.split(/\n+/)) {
    const line = raw.trim();
    if (!line || /^#{1,6}\s/.test(line)) continue;
    const body = line.replace(/^[-*]\s+/, "");
    for (const part of body.split(/(?<=[.!?])\s+/)) {
      const sentence = part.trim();
      if (wordCount(sentence) > 0) sentences.push(sentence);
    }
  }
  return sentences;
}

function bannedHits(text: string): SteHit[] {
  const hits: SteHit[] = [];
  for (const word of STE_BANNED) {
    const count = text.match(new RegExp(`\\b${word}s?\\b`, "gi"))?.length ?? 0;
    if (count > 0) hits.push({ word, count });
  }
  return hits;
}

/**
 * Score 100 minus the share of sentences that break a rule.
 * One issue in five sentences scores 80, which is the default gate.
 * A sentence can count more than once (long and passive, or a banned word).
 */
export function checkSte(text: string, threshold = 80): SteReport {
  const prose = proseOnly(text);
  const sentences = sentencesOf(prose);
  const long = sentences.filter((sentence) => wordCount(sentence) > STE_MAX_WORDS).length;
  const passive = sentences.filter((sentence) => PASSIVE.test(sentence)).length;
  const banned = bannedHits(prose);
  const issues = long + passive + banned.reduce((sum, hit) => sum + hit.count, 0);
  const score = Math.max(0, Math.min(100, Math.round(100 * (1 - issues / Math.max(sentences.length, 1)))));
  return {
    score,
    threshold,
    pass: score >= threshold,
    sentences: sentences.length,
    long,
    passive,
    banned,
  };
}

/** One block for the terminal. The first line is the gate. The second line is the counts. */
export function formatSteReport(name: string, report: SteReport): string {
  const mark = report.pass ? "pass" : "fail";
  const listed = report.banned
    .map((hit) => (hit.count > 1 ? `${hit.word}×${hit.count}` : hit.word))
    .join(", ");
  const banned = listed ? `${report.banned.reduce((sum, hit) => sum + hit.count, 0)} (${listed})` : "0";
  return `${name}  ${report.score}/100  ${mark}\n  sentences: ${report.sentences}  long: ${report.long}  passive: ${report.passive}  banned: ${banned}`;
}

/** Flags after `lilac ste-check`. Throws the usage line on a bad flag. */
export function parseSteArgs(args: readonly string[]): { threshold: number; files: string[] } {
  let threshold = 80;
  const files: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] ?? "";
    if (arg === "--threshold") {
      const raw = args[++i];
      const value = Number(raw);
      if (raw === undefined || !Number.isInteger(value) || value < 0 || value > 100) throw new Error(USAGE);
      threshold = value;
      continue;
    }
    if (arg.startsWith("-")) throw new Error(USAGE);
    files.push(arg);
  }
  return { threshold, files };
}
