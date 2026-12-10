import { foldThreads, newThreadId } from "@lilac/core/channel-threads";
import type {
  ArtefactEntry,
  ChannelEvent,
  ChannelMessage,
  GraphFile,
  GraphSummary,
  InboundAttachment,
  Item,
  Methods,
  TraceEvent,
} from "@lilac/core/protocol";
import { GRAPH_TIMELINE_BINS, PROTOCOL_VERSION } from "@lilac/core/protocol";
import type { ChatMessage } from "../claims/extract";
import { readPaper } from "../claims/paper";
import { PAPER_PATH, paperFor, seedSteps } from "../claims/play";
import type { PdfRead } from "../claims/read-pdf";
import { isSeedDraft, SEED_DRAFT, SEED_REPLY } from "../claims/seed";
import type { Core } from "../core";
import { CHAT_PROXY_URL } from "./chat-proxy";
import { runPaper } from "./paper-run";
import { isPublicHostname } from "./public-host";
import { type ChatActions, graphSlug, type OpenedGraph, takeChatActions } from "./take-actions";
import { isWrittenArtefact, takeProjectFiles } from "./take-files";

const AGENT = "Blackboard";

const member = {
  name: AGENT,
  role: AGENT,
  harness: "opencode" as const,
  provider: "openrouter",
  color: "#e6e6e6",
  coordinator: true,
};

export { isPublicHostname };

/** The published site, once the proxy URL is set. A desktop shell or a hosted `?env=` page keeps its own core. */
export function isPagesChat(hostname: string, hasShell: boolean, hosted: boolean) {
  if (!CHAT_PROXY_URL || hasShell || hosted) return false;
  return isPublicHostname(hostname);
}

type PagesOptions = {
  fetch?: typeof fetch;
  url?: string;
  /** Tests skip the waits. The browser reads the reduced-motion setting. */
  reduceMotion?: boolean;
  wait?: (ms: number) => Promise<void>;
  /** Tests read a fixed paper. The browser reads the PDF with pdf.js. */
  readPdf?: (bytes: Uint8Array) => Promise<PdfRead>;
};

/** The pause between claims lighting up on the paper. */
const PAPER_BEAT_MS = 1600;

type StoredFile = { body: string; modifiedAt: number };

const META_BLOCK = /<script\b[^>]*\bid=["']lilac-artefact["'][^>]*>([\s\S]*?)<\/script>/i;
const TITLE_TAG = /<title\b[^>]*>([\s\S]*?)<\/title>/i;

/** Title and type from the artefact's own metadata block, then its `<title>`. */
function artefactEntry(path: string, html: string, modifiedAt: number): ArtefactEntry {
  let block: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(META_BLOCK.exec(html)?.[1] ?? "{}");
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed))
      block = parsed as Record<string, unknown>;
  } catch {
    // A broken block still opens. The title falls back to the file name.
  }
  const text = (key: string) => {
    const value = block[key];
    return typeof value === "string" && value.trim() ? value.trim() : undefined;
  };
  const fallback =
    path
      .split("/")
      .pop()
      ?.replace(/\.html$/i, "") || path;
  return {
    path,
    type: block.type === "note" ? "note" : "view",
    title: text("title") ?? TITLE_TAG.exec(html)?.[1]?.trim() ?? fallback,
    createdBy: text("createdBy") ?? AGENT,
    createdAt: text("createdAt"),
    modifiedAt,
    kept: path.startsWith("artefacts/"),
  };
}

function bytesBase64(bytes: Uint8Array) {
  let binary = "";
  for (let at = 0; at < bytes.length; at += 0x8000)
    binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return btoa(binary);
}

const encodeBase64 = (text: string) => bytesBase64(new TextEncoder().encode(text));

function decodeBase64(base64: string) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let at = 0; at < binary.length; at++) bytes[at] = binary.charCodeAt(at);
  return bytes;
}

/** A paper and what it says, for the next question about it. Short enough for one backend message. */
function paperContext(html: string) {
  const paper = readPaper(html);
  if (!paper?.pdf) return undefined;
  const claims = paper.claims.map(
    (claim) =>
      `${claim.id.toUpperCase()} (${claim.locator}): ${claim.text} Passage: "${claim.excerpt}"${
        claim.lab
          ? ` The reader marked it ${claim.lab.action}${claim.lab.note ? `: ${claim.lab.note}` : ""}.`
          : ""
      }`,
  );
  return `The reader sent the paper "${paper.title}". Its claims:\n${claims.join("\n")}`.slice(0, 3900);
}

/** The A-Lab link, already in the composer on the public chat. A desktop core starts empty. */
export function openingDraft(hostname: string, hasShell: boolean, hosted: boolean) {
  return isPagesChat(hostname, hasShell, hosted) ? SEED_DRAFT : "";
}

/** A core that chats through the proxy and keeps the files the agent writes. The key never comes to the browser. */

export function createPagesCore(options: PagesOptions = {}): Core {
  const fetchImpl = options.fetch ?? fetch;
  const url = options.url ?? CHAT_PROXY_URL;
  const wait = options.wait ?? ((ms: number) => new Promise((resolve) => setTimeout(resolve, ms)));
  const reduceMotion =
    options.reduceMotion ??
    (typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches);
  const history: ChannelMessage[] = [];
  const trace: TraceEvent[] = [];
  const files = new Map<string, StoredFile>();
  // PDFs the person sent. They stay in this tab: only their sentences go to the backend.
  const uploads = new Map<string, Uint8Array>();
  const readPdf =
    options.readPdf ??
    ((bytes: Uint8Array) => import("../claims/read-pdf").then((module) => module.readPdf(bytes)));
  type StoredRow = { id: string; title: string; url: string; note: string; added: string };
  type StoredGraph = { name: string; about: string; rows: StoredRow[] };
  const graphs = new Map<string, StoredGraph>();
  let seq = 0;
  const listeners = new Map<string, Set<(params: never) => void>>();

  const notify = (method: string, params: unknown) => {
    if (method === "channel/event" && (params as ChannelEvent).kind === "message")
      history.push((params as ChannelEvent & { kind: "message" }).message);
    for (const listener of listeners.get(method) ?? []) listener(params as never);
  };

  const remember = (path: string, body: string) => {
    const modifiedAt = Date.now();
    files.set(path, { body, modifiedAt });
    if (isWrittenArtefact(path)) notify("artefacts/changed", { path });
    if (path.toLowerCase().endsWith(".md")) notify("notes/changed", { path, markdown: body });
  };

  const listArtefacts = (): ArtefactEntry[] =>
    [...files.entries()]
      .filter(([path]) => isWrittenArtefact(path))
      .map(([path, file]) => artefactEntry(path, file.body, file.modifiedAt))
      .sort((a, b) => b.modifiedAt - a.modifiedAt);

  const today = () => new Date().toISOString().slice(0, 10);

  const summaryOf = (graph: StoredGraph): GraphSummary => ({
    name: graph.name,
    items: graph.rows.length,
    backlog: 0,
    about: graph.about,
    ...(graph.rows.length ? { newest: graph.rows[graph.rows.length - 1]?.added } : {}),
    timeline: Array.from({ length: GRAPH_TIMELINE_BINS }, (_, index) =>
      index === GRAPH_TIMELINE_BINS - 1 ? graph.rows.length : 0,
    ),
  });

  const itemOf = (row: StoredRow): Item => ({
    id: row.id,
    list: "items",
    title: row.title,
    kind: row.url ? "site" : "other",
    links: row.url ? [row.url] : [],
    added: row.added,
    read: false,
    tags: [],
    suggested_tags: [],
    entities: [],
    interfaces: [],
    cites: [],
    related: [],
    note: row.note,
    body: "",
    overview: row.note,
    abstract: "",
    digest: "",
  });

  const fileOf = (graph: StoredGraph): GraphFile => ({
    v: 1,
    name: graph.name,
    tags: [],
    suggested: [],
    items: graph.rows.map(itemOf),
    edges: [],
    frontier: [...graph.rows].reverse().map((row) => row.id),
  });

  const post = (message: ChannelMessage) => notify("channel/event", { kind: "message", message });

  const rememberGraph = (opened: OpenedGraph) => {
    const current = graphs.get(opened.name) ?? { name: opened.name, about: "", rows: [] };
    if (opened.about) current.about = opened.about;
    const used = new Set(current.rows.map((row) => row.id));
    const added = today();
    for (const row of opened.rows) {
      if (current.rows.some((have) => have.title === row.title && have.url === row.url)) continue;
      const base = graphSlug(row.title) || "row";
      let id = base;
      let n = 2;
      while (used.has(id)) id = `${base}-${n++}`;
      used.add(id);
      current.rows.push({ id, title: row.title, url: row.url, note: row.note, added });
    }
    graphs.set(opened.name, current);
    notify("graphs/changed", { name: opened.name });
  };

  const threadBy = (idOrTopic: string) => {
    const key = idOrTopic.trim().toLowerCase();
    const coded = newThreadId(key, []).toLowerCase();
    return foldThreads(history).find(
      (thread) =>
        thread.id.toLowerCase() === key ||
        thread.topic.toLowerCase() === key ||
        thread.id.toLowerCase() === coded ||
        newThreadId(thread.topic, []).toLowerCase() === key,
    );
  };

  const applyActions = (actions: ChatActions) => {
    for (const opened of actions.threads.open) {
      const id = newThreadId(opened.topic, foldThreads(history));
      const time = Date.now();
      post({
        id: crypto.randomUUID(),
        from: AGENT,
        to: "user",
        kind: "thread",
        text: opened.topic,
        time,
        thread: id,
        threadStatus: "open",
        audience: [AGENT],
      });
      if (!opened.opening) continue;
      post({
        id: crypto.randomUUID(),
        from: AGENT,
        to: "user",
        kind: "say",
        text: opened.opening,
        time: Date.now(),
        thread: id,
      });
    }
    for (const closed of actions.threads.close) {
      const thread = threadBy(closed.id);
      if (!thread || thread.status === "closed") continue;
      post({
        id: crypto.randomUUID(),
        from: AGENT,
        to: "user",
        kind: "thread",
        text: closed.summary || "Closed.",
        time: Date.now(),
        thread: thread.id,
        threadStatus: "closed",
      });
    }
    for (const graph of actions.graphs) rememberGraph(graph);
  };

  const spoken = (actions: ChatActions) => {
    const opened = actions.threads.open[0];
    if (opened) return `Opened a thread on ${opened.topic}.`;
    if (actions.threads.close.length) return "Closed the thread.";
    const graph = actions.graphs[0];
    if (!graph) return "Done.";
    const count = graph.rows.length;
    return count
      ? `Saved ${count} ${count === 1 ? "row" : "rows"} in ${graph.name}.`
      : `Opened the ${graph.name} graph.`;
  };

  const call = (async (method: keyof Methods, params?: unknown) => {
    if (method === "health") return { pid: 0, project: "Blackboard", protocol: PROTOCOL_VERSION };
    if (method === "agents/roster") return [member];
    if (method === "agents/list") return ["opencode"];
    if (method === "roster/state") return { edited: false, history: [] };
    if (method === "channel/history") return history.slice();
    if (method === "trace/list") return trace.slice();
    if (method === "sync/placement") return null;
    if (method === "permissions/read") return { mode: "agent", level: "default" };
    if (method === "permissions/set") return { mode: "agent", level: "default" };
    if (method === "settings/read") return { agents: [], network: { mode: "off", allow: [] } };
    if (method === "transcripts/read") return { on: false, folder: "" };
    if (method === "keys/status" || method === "logins/status") return [];
    if (method === "keys/set") throw new Error("The OpenRouter key stays on the server.");
    if (method === "graph/read") return { questions: [] };
    if (method === "tasks/list") return { tasks: [], proposals: [] };
    if (method === "review/list") return {};
    if (method === "agents/add") return [member];
    if (method === "skills/list")
      return [
        {
          name: "artefacts",
          description:
            "How to write a Blackboard artefact, a self-contained HTML page the user reads beside the chat.",
          source: "lilac",
          scope: "app",
        },
      ];
    if (method === "artefacts/list") return listArtefacts();
    if (method === "files/list") return { files: [...files.keys(), ...uploads.keys()], symlinks: [] };
    if (method === "artefacts/read") {
      const path = (params as { path?: string } | undefined)?.path ?? "";
      const file = files.get(path);
      if (!file || !isWrittenArtefact(path)) throw new Error("That artefact is not in this chat.");
      return { html: file.body, entry: artefactEntry(path, file.body, file.modifiedAt) };
    }
    if (method === "artefacts/write") {
      const { path, html, base } = params as { path: string; html: string; base: string };
      const current = files.get(path)?.body;
      if (current !== undefined && current !== base) return { html: current };
      remember(path, html);
      return { html };
    }
    if (method === "notes/read") {
      const path = (params as { path?: string } | undefined)?.path ?? "";
      const file = files.get(path);
      if (!file) throw new Error("That file is not in this chat.");
      return file.body;
    }
    if (method === "notes/write") {
      const { path, markdown, base } = params as { path: string; markdown: string; base: string };
      const current = files.get(path)?.body;
      if (current !== undefined && current !== base) return { markdown: current };
      remember(path, markdown);
      return { markdown };
    }
    if (method === "files/read") {
      const { path, maxBytes } = params as { path: string; maxBytes?: number };
      const upload = uploads.get(path);
      if (upload) {
        if (maxBytes !== undefined && upload.byteLength > maxBytes) return { size: upload.byteLength };
        return { size: upload.byteLength, base64: bytesBase64(upload) };
      }
      const file = files.get(path);
      if (!file) throw new Error("That file is not in this chat.");
      const size = new TextEncoder().encode(file.body).byteLength;
      if (maxBytes !== undefined && size > maxBytes) return { size };
      return { size, base64: encodeBase64(file.body) };
    }
    if (method === "graphs/list") return [...graphs.values()].map(summaryOf);
    if (method === "graphs/read") {
      const name = (params as { name?: string } | undefined)?.name ?? "";
      const graph = graphs.get(name);
      if (!graph) throw new Error("That graph is not here.");
      return fileOf(graph);
    }
    if (method === "graphs/create") {
      const { name, personal } = (params ?? {}) as { name?: string; personal?: boolean };
      const slug = graphSlug(name ?? "");
      if (!slug) throw new Error("Name the graph.");
      const stored = personal ? `personal:${slug}` : slug;
      if (!graphs.has(stored)) graphs.set(stored, { name: stored, about: "", rows: [] });
      const graph = graphs.get(stored);
      if (!graph) throw new Error("Name the graph.");
      notify("graphs/changed", { name: stored });
      return summaryOf(graph);
    }
    if (method === "graphs/about") {
      const { name, about } = (params ?? {}) as { name?: string; about?: string };
      const graph = graphs.get(name ?? "");
      if (!graph) throw new Error("That graph is not here.");
      graph.about = (about ?? "").trim();
      notify("graphs/changed", { name: graph.name });
      return summaryOf(graph);
    }
    if (String(method).endsWith("/list")) return [];
    if (method === "channel/send") {
      const sent = (params ?? {}) as { text?: string; attachments?: InboundAttachment[] };
      const uploaded = (sent.attachments ?? []).flatMap((item) => (item.kind === "bytes" ? [item] : []));
      const pdf = uploaded.find((item) => /\.pdf$/i.test(item.name));
      // The A-Lab link the box opens with is not a question about the paper the person sent.
      const typed = sent.text?.trim() ?? "";
      const text = pdf && isSeedDraft(typed) ? "" : typed;
      if (uploaded.length > 0 && !pdf) throw new Error("Attach a PDF. Other files are not read here yet.");
      if (!text && !pdf) throw new Error("Send a message.");
      if (!url) throw new Error("Chat is not configured.");
      const context = [...files.values()].flatMap((file) => paperContext(file.body) ?? []).slice(-1);
      const prior = [
        ...context.map((content) => ({ role: "user", content })),
        ...history
          .filter((message) => message.kind === "say" && message.text.trim())
          .slice(-15)
          .map((message) => ({
            role: message.from === "user" ? "user" : "assistant",
            content: message.text,
          })),
      ];
      const id = crypto.randomUUID();
      const now = Date.now();
      const paperBytes = pdf ? decodeBase64(pdf.base64) : undefined;
      const pdfPath = pdf ? `papers/${pdf.name.split(/[\\/]/).pop()}` : undefined;
      if (pdfPath && paperBytes) uploads.set(pdfPath, paperBytes);
      // The channel shows this line before the model answers. The reply is a second event.
      notify("channel/event", {
        kind: "message",
        message: {
          id,
          from: "user",
          to: AGENT,
          kind: "say",
          text,
          time: now,
          ...(pdf && pdfPath && paperBytes
            ? {
                attachments: [
                  {
                    name: pdf.name,
                    bytes: paperBytes.byteLength,
                    mime: "application/pdf",
                    role: "pdf",
                    path: pdfPath,
                  },
                ],
              }
            : {}),
        },
      });
      notify("channel/event", { kind: "turn", agent: AGENT, working: true });
      // The thinking bubble is a prompt in the trace, the same signal a working agent sends.
      const prompt: TraceEvent = { kind: "prompt", agent: AGENT, text, seq: ++seq, time: now };
      trace.push(prompt);
      notify("trace/event", prompt);
      try {
        // The seeded link plays the recording, as the demo does: each beat is a step of one turn, and the
        // reply is one line at the end. The person's line is already up, and thinking stays until then.
        if (isSeedDraft(text)) {
          for (const step of seedSteps(reduceMotion)) {
            if (step.wait > 0) await wait(step.wait);
            const tool: TraceEvent = {
              kind: "update",
              agent: AGENT,
              update: {
                sessionUpdate: "tool_call",
                toolCallId: `seed-${step.frame.ms}`,
                title: step.frame.line,
                status: "completed",
              },
              seq: ++seq,
              time: Date.now(),
            };
            trace.push(tool);
            notify("trace/event", tool);
            remember(PAPER_PATH, paperFor(step.frame));
          }
          notify("channel/event", {
            kind: "message",
            message: {
              id: crypto.randomUUID(),
              from: AGENT,
              to: "user",
              kind: "say",
              text: SEED_REPLY,
              time: Date.now(),
            },
          });
          return { id, files: [PAPER_PATH] };
        }
        if (pdf && pdfPath && paperBytes) {
          const name = pdfPath.slice("papers/".length);
          const path = `artefacts/${graphSlug(name.replace(/\.pdf$/i, "")) || "paper"}.html`;
          // Each step is the working line until the next one starts, then it is done.
          let open: string | undefined;
          const update = (event: TraceEvent) => {
            trace.push(event);
            notify("trace/event", event);
          };
          const settle = () => {
            if (!open) return;
            update({
              kind: "update",
              agent: AGENT,
              update: { sessionUpdate: "tool_call_update", toolCallId: open, status: "completed" },
              seq: ++seq,
              time: Date.now(),
            });
            open = undefined;
          };
          const step = (title: string) => {
            settle();
            open = `paper-${seq + 1}`;
            update({
              kind: "update",
              agent: AGENT,
              update: { sessionUpdate: "tool_call", toolCallId: open, title, status: "in_progress" },
              seq: ++seq,
              time: Date.now(),
            });
          };
          const ask = async (messages: ChatMessage[]) => {
            const answer = await fetchImpl(url, {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ task: "claims", messages }),
            });
            const payload = (await answer.json().catch(() => ({}))) as { text?: string; error?: string };
            if (!answer.ok || !payload.text)
              throw new Error(payload.error || "Blackboard could not read the paper");
            return payload.text;
          };
          const read = await readPdf(paperBytes);
          const result = await runPaper(
            { name, pdf: pdfPath, read, question: text },
            {
              ask,
              step,
              current: () => files.get(path)?.body,
              write: (html) => remember(path, html),
              wait,
              beat: reduceMotion ? 0 : PAPER_BEAT_MS,
            },
          ).finally(settle);
          post({
            id: crypto.randomUUID(),
            from: AGENT,
            to: "user",
            kind: "say",
            text: result.reply,
            time: Date.now(),
            paper: path,
          });
          return { id, files: [path] };
        }
        const response = await fetchImpl(url, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ messages: [...prior, { role: "user", content: text }] }),
        });
        const payload = (await response.json().catch(() => ({}))) as { text?: string; error?: string };
        if (!response.ok || !payload.text) throw new Error(payload.error || "Blackboard could not reply");
        const written = takeProjectFiles(payload.text);
        for (const file of written.files) remember(file.path, file.body);
        const actions = takeChatActions(written.text);
        applyActions(actions);
        notify("channel/event", {
          kind: "message",
          message: {
            id: crypto.randomUUID(),
            from: AGENT,
            to: "user",
            kind: "say",
            text: actions.text || spoken(actions),
            time: Date.now(),
          },
        });
        return { id, files: written.files.map((file) => file.path) };
      } finally {
        const stop: TraceEvent = {
          kind: "stop",
          agent: AGENT,
          stopReason: "end_turn",
          seq: ++seq,
          time: Date.now(),
        };
        trace.push(stop);
        notify("trace/event", stop);
        notify("channel/event", { kind: "turn", agent: AGENT, working: false });
      }
    }
    throw new Error(`${method} is not available on the public site`);
  }) as Core["call"];

  const on: Core["on"] = (method, listener) => {
    const set = listeners.get(method) ?? new Set();
    set.add(listener as (params: never) => void);
    listeners.set(method, set);
    return () => set.delete(listener as (params: never) => void);
  };

  return { call, on };
}
