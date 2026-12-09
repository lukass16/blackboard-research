import type { Progress } from "./bridge";

const UNITS: Array<[Intl.RelativeTimeFormatUnit, number]> = [
  ["day", 86_400_000],
  ["hour", 3_600_000],
  ["minute", 60_000],
];

/** "2 hours ago", "yesterday", or "just now": how long before `now` a moment was. */
export function agoText(moment: number, now: number): string {
  const elapsed = now - moment;
  const format = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
  for (const [unit, size] of UNITS) {
    if (elapsed >= size) return format.format(-Math.floor(elapsed / size), unit);
  }
  return "just now";
}

/** "Opened 2 hours ago", or "Not opened yet" for a project without a first open. */
export function lastOpenedText(lastOpened: number | undefined, now: number): string {
  return lastOpened ? `Opened ${agoText(lastOpened, now)}` : "Not opened yet";
}

/** The card's research hint, from counts read out of the project's git history. */
export function progressText({ questions, open, findings }: Progress): string {
  if (questions === 0) return "No research yet";
  const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;
  return `${plural(open, "open question")} · ${plural(findings, "finding")}`;
}
