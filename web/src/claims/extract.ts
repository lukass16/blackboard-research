/**
 * Reading a paper through the chat backend, in two asks. The paper goes as numbered sentences, so the model
 * cites a claim by number and the highlight is always the paper's own words. The first ask cuts the claims,
 * the second checks them. Replies are parsed leniently: a field the model got wrong is dropped, not fatal.
 */

import { blankChecks, CHECK_ORDER, type Check, type CheckStatus, type Claim, substantiate } from "./model";
import type { ClaimLink } from "./paper";
import type { Sentence } from "./sentences";

export type ChatMessage = { role: "user" | "assistant"; content: string };

/** How much of the paper is sent: the abstract, introduction and results of most papers. */
export const PAPER_CHARS = 22_000;
/** The backend takes messages up to 4000 characters. */
const CHUNK_CHARS = 3_800;
const MAX_CLAIMS = 6;

/** The sentences that fit, in order. */
export function sentSentences(sentences: Sentence[], limit = PAPER_CHARS): Sentence[] {
  const sent: Sentence[] = [];
  let used = 0;
  for (const sentence of sentences) {
    const line = `[${sentence.n}] ${sentence.text}\n`;
    if (used + line.length > limit) break;
    used += line.length;
    sent.push(sentence);
  }
  return sent;
}

/** The paper as user messages, each short enough for the backend. */
export function paperMessages(sentences: Sentence[]): ChatMessage[] {
  const chunks: string[] = [];
  let current = "";
  for (const sentence of sentSentences(sentences)) {
    const line = `[${sentence.n}] ${sentence.text}\n`;
    if (current && current.length + line.length > CHUNK_CHARS) {
      chunks.push(current);
      current = "";
    }
    current += line;
  }
  if (current) chunks.push(current);
  return chunks.map((chunk, index) => ({
    role: "user",
    content: `Paper, part ${index + 1} of ${chunks.length}, as numbered sentences:\n${chunk}`,
  }));
}

export function claimsAsk(question?: string): string {
  const asked = question?.trim() ? `\nThe reader also wrote: ${question.trim().slice(0, 600)}` : "";
  return `Name the paper's 3 to 5 main claims, most important first. Reply with JSON only:
{"title":"the paper's title","claims":[{"text":"the claim in at most 12 plain words","sentence":N}],"links":[{"from":"c1","to":"c2","kind":"support|conflict|qualify|depend"}]}
"sentence" is the number of the one sentence that states the claim. Claims are c1, c2, ... in order. A link says how one claim bears on another; leave it out when they are unrelated.${asked}`;
}

export function checksAsk(claims: Claim[], question?: string): string {
  const listed = claims.map((claim) => `${claim.id}: ${claim.text} (sentence: ${claim.excerpt})`).join("\n");
  const asked = question?.trim()
    ? ` If the reader asked something, answer it there too: ${question.trim().slice(0, 600)}`
    : "";
  return `These are the paper's claims:
${listed}

Check each claim four ways. reproducibility: could someone rerun it? data: is there enough data? metric: does the measurement fit the claim? leakage: could test data have reached training? Status is pass, partial, fail, or not reported. A fail must cite the sentence that shows it. Reply with JSON only:
{"reply":"two short sentences for the reader: what holds and what to doubt","checks":{"c1":{"reproducibility":{"status":"pass","note":"at most 12 words","sentence":N},"data":{...},"metric":{...},"leakage":{...}}}}${asked}`;
}

/** The JSON object in a reply, with or without a code fence or prose around it. */
export function parseJson(text: string): Record<string, unknown> | undefined {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return undefined;
  try {
    const parsed: unknown = JSON.parse(text.slice(start, end + 1));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}

const text = (value: unknown, max = 200) =>
  typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "";

/** A sentence number: 5, "5", "[5]", or "S5". */
function numberOf(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isInteger(value)) return value;
  const match = typeof value === "string" ? value.match(/\d+/) : null;
  return match ? Number(match[0]) : undefined;
}

const KINDS: ClaimLink["kind"][] = ["support", "conflict", "qualify", "depend"];

function linkKind(value: unknown): ClaimLink["kind"] | undefined {
  const word = text(value).toLowerCase();
  return KINDS.find((kind) => word.startsWith(kind.slice(0, 5)));
}

export type ReadClaims = { title?: string; claims: Claim[]; links: ClaimLink[] };

/** The first ask's reply as claims on their sentences. A claim on a sentence the paper lacks is dropped. */
export function claimsFrom(reply: Record<string, unknown> | undefined, sentences: Sentence[]): ReadClaims {
  const byNumber = new Map(sentences.map((sentence) => [sentence.n, sentence]));
  const raw = Array.isArray(reply?.claims) ? reply.claims : [];
  const renamed = new Map<string, string>();
  const claims: Claim[] = [];
  raw.forEach((item, index) => {
    if (claims.length >= MAX_CLAIMS || !item || typeof item !== "object") return;
    const fields = item as Record<string, unknown>;
    const sentence = byNumber.get(numberOf(fields.sentence) ?? -1);
    const said = text(fields.text, 160);
    if (!sentence || !said) return;
    const id = `c${claims.length + 1}`;
    renamed.set(text(fields.id) || `c${index + 1}`, id);
    claims.push({
      id,
      text: said,
      excerpt: sentence.text,
      locator: `p. ${sentence.page}`,
      page: sentence.page,
      checks: blankChecks(),
    });
  });
  const links: ClaimLink[] = [];
  for (const item of Array.isArray(reply?.links) ? reply.links : []) {
    const fields = (Array.isArray(item) ? { from: item[0], to: item[1], kind: item[2] } : item) as
      | Record<string, unknown>
      | undefined;
    const from = renamed.get(text(fields?.from));
    const to = renamed.get(text(fields?.to));
    const kind = linkKind(fields?.kind);
    if (!from || !to || from === to || !kind) continue;
    if (links.some((link) => link.from === from && link.to === to)) continue;
    links.push({ from, to, kind });
  }
  const title = text(reply?.title, 240) || undefined;
  return { title, claims, links };
}

const STATUSES: CheckStatus[] = ["pass", "partial", "fail", "not reported"];

function statusOf(value: unknown): CheckStatus | undefined {
  const word = text(value).toLowerCase().replace(/[_-]/g, " ");
  return STATUSES.find((status) => word === status) ?? (word.startsWith("not") ? "not reported" : undefined);
}

/** One check from `{status, note, sentence}`, `[status, note, sentence]`, or a bare status. */
function checkFrom(id: Check["id"], value: unknown, byNumber: Map<number, Sentence>): Check {
  const fields = Array.isArray(value)
    ? { status: value[0], note: value[1], sentence: value[2] }
    : value && typeof value === "object"
      ? (value as Record<string, unknown>)
      : { status: value };
  const status = statusOf(fields.status) ?? "not reported";
  const evidence = byNumber.get(numberOf(fields.sentence) ?? -1)?.text;
  return { id, status, note: text(fields.note, 140), ...(evidence ? { evidence } : {}) };
}

/** The second ask's reply on the claims. A fail without a sentence from the paper becomes partial. */
export function withChecks(
  claims: Claim[],
  reply: Record<string, unknown> | undefined,
  sentences: Sentence[],
): { claims: Claim[]; reply?: string } {
  const byNumber = new Map(sentences.map((sentence) => [sentence.n, sentence]));
  const paper = sentences.map((sentence) => sentence.text).join("\n");
  const all =
    reply?.checks && typeof reply.checks === "object" ? (reply.checks as Record<string, unknown>) : {};
  const checked = claims.map((claim) => {
    const mine = all[claim.id];
    if (!mine || typeof mine !== "object") return claim;
    const fields = mine as Record<string, unknown>;
    const checks = CHECK_ORDER.map((id) => checkFrom(id, fields[id], byNumber));
    return { ...claim, checks: substantiate(checks, paper) };
  });
  return { claims: checked, reply: text(reply?.reply, 600) || undefined };
}
