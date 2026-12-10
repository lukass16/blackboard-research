/**
 * A paper the person sent, read the way the demo reads A-Lab: the PDF opens beside the chat, each claim the
 * backend finds lights its sentence one beat at a time, then the checks colour each highlight. Every beat is a
 * step of one turn and a new version of the paper artefact, so the file reader follows along.
 */

import {
  type ChatMessage,
  checksAsk,
  claimsAsk,
  claimsFrom,
  paperMessages,
  parseJson,
  withChecks,
} from "../claims/extract";
import type { Claim } from "../claims/model";
import { type ClaimLink, paperHtml, readPaper } from "../claims/paper";
import type { PdfRead } from "../claims/read-pdf";

export type PaperRunDeps = {
  /** One completion from the chat backend for these messages. */
  ask: (messages: ChatMessage[]) => Promise<string>;
  /** A step line in the turn. It is the working line until the next step starts. */
  step: (line: string) => void;
  /** The paper artefact as it is now, so a mark the person made mid-run is kept. */
  current: () => string | undefined;
  write: (html: string) => void;
  wait: (ms: number) => Promise<void>;
  /** The pause between claims lighting up. Zero under reduced motion. */
  beat: number;
};

export type PaperInput = { name: string; pdf: string; read: PdfRead; question?: string };

const label = (claim: Claim) => claim.id.toUpperCase();

/** The weakest check a claim has, for its step line. */
function verdict(claim: Claim) {
  const failed = claim.checks.find((check) => check.status === "fail");
  if (failed) return `fails on ${failed.id}`;
  const partial = claim.checks.find((check) => check.status === "partial");
  if (partial) return `partial on ${partial.id}`;
  return claim.checks.some((check) => check.status === "pass") ? "holds" : "not reported";
}

export async function runPaper(input: PaperInput, deps: PaperRunDeps) {
  const { read } = input;
  const byPage = new Map<number, string[]>();
  for (const sentence of read.sentences)
    byPage.set(sentence.page, [...(byPage.get(sentence.page) ?? []), sentence.text]);
  const paragraphs = [...byPage.values()].map((lines) => lines.join(" "));
  let title = read.title ?? input.name.replace(/\.pdf$/i, "");
  let links: ClaimLink[] = [];

  const write = (claims: Claim[], selected?: string) => {
    // A mark the person put on a highlight while the run went on stays on that claim.
    const marked = readPaper(deps.current() ?? "")?.claims ?? [];
    const kept = claims.map((claim) => {
      const lab = marked.find((item) => item.id === claim.id)?.lab;
      return lab ? { ...claim, lab } : claim;
    });
    deps.write(paperHtml(title, paragraphs, kept, selected, { pdf: input.pdf, pages: read.pages, links }));
  };

  deps.step(`Opened ${input.name} · ${read.pages} ${read.pages === 1 ? "page" : "pages"}`);
  write([]);
  if (read.sentences.length === 0) throw new Error("This PDF has no text to read. A scan needs OCR first.");
  deps.step(`Cutting claims from ${read.sentences.length} sentences`);

  const paper = paperMessages(read.sentences);
  const found = claimsFrom(
    parseJson(await deps.ask([...paper, { role: "user", content: claimsAsk(input.question) }])),
    read.sentences,
  );
  if (found.claims.length === 0) throw new Error("Blackboard found no claims it could place in this paper.");
  if (found.title) title = found.title;
  links = found.links;

  let claims = found.claims;
  // The checks are asked for at once, so the wait for them runs while the claims light up.
  const checking = deps
    .ask([...paper, { role: "user", content: checksAsk(claims, input.question) }])
    .then((text) => withChecks(found.claims, parseJson(text), read.sentences));
  checking.catch(() => {});
  for (let index = 0; index < claims.length; index++) {
    if (index > 0) await deps.wait(deps.beat);
    const claim = claims[index];
    deps.step(`${label(claim)} · ${claim.text}`);
    write(claims.slice(0, index + 1), claim.id);
  }
  await deps.wait(deps.beat);

  deps.step("Checking each claim");
  let reply: string | undefined;
  try {
    const checked = await checking;
    reply = checked.reply;
    for (let index = 0; index < claims.length; index++) {
      if (index > 0) await deps.wait(deps.beat * 0.7);
      claims = claims.map((claim, at) => (at === index ? checked.claims[index] : claim));
      deps.step(`${label(claims[index])} ${verdict(claims[index])}`);
      write(claims, claims[index].id);
    }
  } catch {
    // The claims stand without their checks. The reply says so.
    reply = "The checks did not come back. The claims are on the paper; ask again to check them.";
  }

  const count = `${claims.length} ${claims.length === 1 ? "claim" : "claims"}`;
  return { title, claims, reply: reply ? `${count} in ${title}. ${reply}` : `${count} in ${title}.` };
}
