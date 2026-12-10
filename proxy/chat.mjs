import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * The OpenCode path to OpenRouter: chat completions for one cheap Qwen model.
 * OpenCode names that model `openrouter/<id>` and sends these headers. The key is an argument,
 * never a default, and this module does not log it.
 */

export const MODEL = "qwen/qwen3.7-flash";
export const OPENCODE_MODEL = `openrouter/${MODEL}`;

// The bundle replaces this empty string with the artefacts skill. Tests read the file from the repo.
const ARTEFACT_SKILL = ""; // inline-skill

export function artefactSkillText() {
  if (ARTEFACT_SKILL) return ARTEFACT_SKILL;
  return readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), "../core/skills/artefacts/SKILL.md"),
    "utf8",
  );
}

const PLAIN = "You are Blackboard. Answer directly, in plain language.";

const CHAT_ACTIONS = `This is a chat, not a project. Do not write a project summary.

A thread is a side conversation, never an HTML page. When the user asks to open a thread, answer in one or two sentences and add one tag:

<blackboard-thread topic="Short topic">
One opening sentence.
</blackboard-thread>

When the user asks to close a thread, add:

<blackboard-thread id="topic-code" status="closed">
One sentence on the result.
</blackboard-thread>

The id is the thread's codeword, the first meaningful word of the topic, such as envelope for "Envelope fit".

A knowledge graph is a reading list, never an HTML page. When the user asks for a graph or to add something they read, add one tag. One row per line, title, then a link, then a note:

<blackboard-graph name="reading" about="One line on what it holds">
Title | https://example.com/paper | One sentence
</blackboard-graph>`;

const CLAIMS = `You are Blackboard. You read research papers and cut them into claims.
The user sends a paper as numbered sentences, then asks for claims or for checks on claims.
Reply with JSON only: no prose, no code fence. Keep every note short and in plain words.
Cite sentences by their numbers. Never invent a number that is not in the paper.`;

/** Plain answers, or threads, graphs, and the artefacts skill on the preview. A paper read gets its own prompt. */
export function systemPrompt(artefacts, task) {
  if (task === "claims") return CLAIMS;
  if (!artefacts) return PLAIN;
  return `${PLAIN}

${CHAT_ACTIONS}

When the user asks for an artefact, a note page, a view, slides, or an explainer, follow the artefacts skill and write one self-contained HTML file. A thread or a knowledge graph is never that file. This host has no shell. Put the file in the reply as:

<blackboard-file path="artefacts/slug.html">
<!doctype html>
...
</blackboard-file>

Then put that path on its own line so the user can open it.

${artefactSkillText()}`;
}

const BASE = "https://openrouter.ai/api/v1";
const KEY_PATTERN = /sk-or-[A-Za-z0-9_-]+/g;

/** An arXiv id from a bare id or an abs/pdf link. Anything else is refused. */
export function arxivIdFrom(value) {
  const match = String(value).match(
    /(?:arxiv\.org\/(?:abs|pdf|html)\/)?(\d{4}\.\d{4,5}|[a-z-]+\/\d{7})(?:v\d+)?/i,
  );
  return match?.[1];
}

/** Title and abstract from an arXiv atom feed. The feed's own title is skipped. */
export function arxivAbstract(xml) {
  const titles = [...String(xml).matchAll(/<title>([^<]*)<\/title>/g)].map((match) =>
    match[1].replace(/\s+/g, " ").trim(),
  );
  const title = titles.find((item) => item && item !== "ArXiv Query");
  const summary = String(xml)
    .match(/<summary>([\s\S]*?)<\/summary>/)?.[1]
    ?.replace(/\s+/g, " ")
    .trim();
  if (!title || !summary) return undefined;
  return { title, summary };
}

/** Drop anything shaped like an OpenRouter key before it is stored, logged, or forwarded. */
export function redactSecrets(text) {
  return text.replace(KEY_PATTERN, "[redacted]");
}

/**
 * The messages OpenCode would send. Roles are only user and assistant. Extra fields are ignored,
 * so a client cannot pass a key through.
 */
export function messagesFrom(body) {
  if (!body || typeof body !== "object" || !Array.isArray(body.messages)) {
    throw new Error("Send a messages list");
  }
  if (body.messages.length === 0 || body.messages.length > 20) {
    throw new Error("Send between 1 and 20 messages");
  }
  return body.messages.map((message) => {
    const role = message?.role === "assistant" ? "assistant" : message?.role === "user" ? "user" : "";
    const content = typeof message?.content === "string" ? redactSecrets(message.content).trim() : "";
    if (!role || !content || content.length > 4000)
      throw new Error("Each message needs a short role and text");
    return { role, content };
  });
}

/** The tasks a client can ask for. Anything else is a plain chat. */
export function taskFrom(body) {
  return body && typeof body === "object" && body.task === "claims" ? "claims" : undefined;
}

/**
 * The model thinks before it answers, and that thinking counts against the limit. Too small a limit leaves
 * no room for the answer, and the reply comes back empty.
 */
export function maxTokens(artefacts, task) {
  if (task === "claims") return 6000;
  return artefacts ? 8000 : 4000;
}

/** One completion. `key` is read by the caller from the runtime secret and is not returned. */
export async function complete({
  messages,
  key,
  artefacts = false,
  task,
  fetch: fetchImpl = fetch,
  base = BASE,
}) {
  if (!key) throw new Error("OpenRouter key is not configured");
  const response = await fetchImpl(`${base}/chat/completions`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${key}`,
      "content-type": "application/json",
      "http-referer": "https://opencode.ai/",
      "x-title": "opencode",
    },
    body: JSON.stringify({
      model: MODEL,
      max_tokens: maxTokens(artefacts, task),
      messages: [{ role: "system", content: systemPrompt(artefacts, task) }, ...messages],
    }),
  });
  if (!response.ok) throw new Error("Blackboard could not reply");
  const payload = await response.json();
  const text = payload?.choices?.[0]?.message?.content;
  if (typeof text !== "string" || !text.trim()) throw new Error("Blackboard could not reply");
  return redactSecrets(text).trim();
}
