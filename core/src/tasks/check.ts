import type { EvidenceLine } from "../protocol.js";

/** What a check needs from the project, so it stays a pure function of a report and these two lookups. */
export type EvidenceLookups = {
  /** The text of the paper cited by key (its abstract and converted text), or `undefined` when no row has that key. */
  sourceText(id: string): string | undefined;
  /** Whether a link opens. */
  linkOpens(url: string): Promise<boolean>;
};

const SOURCE_MARK = /\bsource:([A-Za-z0-9_-]+)/g;
// A quoted passage of at least a few words, in straight or curly quotes.
const QUOTE = /"([^"\n]{20,})"|\u201c([^\u201d\n]{20,})\u201d/g;
const LINK = /https?:\/\/[^\s)\]>"]+/g;
const NUMBER = /\d[\d,]*(?:\.\d+)?/g;
// A quote may skip words with an ellipsis. Each piece is checked on its own.
const ELLIPSIS = /\u2026|\.{3}/;

/** Text as it is compared: one case, one kind of quote mark and dash, no line-break hyphens, single spaces. */
const fold = (text: string) =>
  text
    .replace(/(\w)-\s*\n\s*(\w)/g, "$1$2")
    .replace(/[\u201c\u201d\u201e\u00ab\u00bb]/g, '"')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u2010-\u2015\u2212]/g, "-")
    .replace(/\s+/g, " ")
    .toLowerCase()
    .trim();

/** The numbers in a text, written without thousands commas, so `1,200` and `1200` agree. */
const numbersIn = (text: string) => (text.match(NUMBER) ?? []).map((number) => number.replace(/,/g, ""));

/**
 * Check what a report says against what it cites. A line that names a paper (`source:<key>`) and quotes it is a
 * claim. Two checks are hard, because a report that fails them cannot be trusted: every `source:` key is a paper
 * the project has, and every quote is found in the text of a paper named on its line. Two only warn: a link
 * opens, and each number in a claim also appears in its quote. One line per item, in the order of the report.
 */
export async function checkEvidence(report: string, lookups: EvidenceLookups): Promise<EvidenceLine[]> {
  // Fenced code may show the syntax without claiming anything.
  const prose = report.replace(/^(```|~~~)[\s\S]*?^\1/gm, "");
  const lines: EvidenceLine[] = [];

  const keys = [...new Set([...prose.matchAll(SOURCE_MARK)].map((match) => match[1] as string))];
  for (const key of keys)
    lines.push(
      lookups.sourceText(key) === undefined
        ? { kind: "source", state: "fail", subject: key, detail: "no paper with this key" }
        : { kind: "source", state: "ok", subject: key },
    );

  for (const row of prose.split("\n")) {
    const quotes = [...row.matchAll(QUOTE)].map((match) => (match[1] ?? match[2]) as string);
    if (quotes.length === 0) continue;
    const cited = [...new Set([...row.matchAll(SOURCE_MARK)].map((match) => match[1] as string))];
    const texts = cited.flatMap((key) => lookups.sourceText(key) ?? []).map(fold);
    for (const quote of quotes) {
      if (cited.length === 0) {
        lines.push({ kind: "quote", state: "warn", subject: quote, detail: "names no source" });
        continue;
      }
      const pieces = quote.split(ELLIPSIS).map(fold).filter(Boolean);
      const found = texts.some((text) => pieces.every((piece) => text.includes(piece)));
      lines.push(
        found
          ? { kind: "quote", state: "ok", subject: quote }
          : { kind: "quote", state: "fail", subject: quote, detail: `not found in ${cited.join(", ")}` },
      );
    }
    // The claim's own numbers are the ones outside its quotes, marks and links.
    const claim = row
      .replace(QUOTE, " ")
      .replace(SOURCE_MARK, " ")
      .replace(LINK, " ")
      .replace(/^\s*(?:[-*+]|\d+[.)])\s+/, "");
    const quoted = new Set(numbersIn(quotes.join(" ")));
    for (const number of new Set(numbersIn(claim)))
      lines.push(
        quoted.has(number)
          ? { kind: "number", state: "ok", subject: number }
          : { kind: "number", state: "warn", subject: number, detail: "not in its quote" },
      );
  }

  const urls = [...new Set((prose.match(LINK) ?? []).map((url) => url.replace(/[.,;:!?]+$/, "")))];
  for (const url of urls)
    lines.push(
      (await lookups.linkOpens(url).catch(() => false))
        ? { kind: "link", state: "ok", subject: url }
        : { kind: "link", state: "warn", subject: url, detail: "did not open" },
    );
  return lines;
}

/** The result as an agent reads it: a verdict line, then one line per item that needs attention. */
export function formatEvidence(lines: readonly EvidenceLine[]): string {
  const fails = lines.filter((line) => line.state === "fail").length;
  const warns = lines.filter((line) => line.state === "warn").length;
  const head = `${lines.length} checked: ${fails} hard ${fails === 1 ? "failure" : "failures"}, ${warns} ${warns === 1 ? "warning" : "warnings"}.`;
  const items = lines.map(
    (line) => `${line.state} ${line.kind} ${line.subject}${line.detail ? `: ${line.detail}` : ""}`,
  );
  return [head, ...items].join("\n");
}
