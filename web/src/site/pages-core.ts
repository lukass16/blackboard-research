import type { ArtefactEntry, ChannelEvent, ChannelMessage, Methods, TraceEvent } from "@lilac/core/protocol";
import { PROTOCOL_VERSION } from "@lilac/core/protocol";
import type { Core } from "../core";
import { CHAT_PROXY_URL } from "./chat-proxy";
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

/** Hosts that serve the static site. A CloudFront hostname is the preview; the custom domains are the stable site. */
export function isPublicHostname(hostname: string) {
  return (
    hostname === "blackboard-research.com" ||
    hostname === "www.blackboard-research.com" ||
    hostname.endsWith(".cloudfront.net")
  );
}

/** The published site, once the proxy URL is set. A desktop shell or a hosted `?env=` page keeps its own core. */
export function isPagesChat(hostname: string, hasShell: boolean, hosted: boolean) {
  if (!CHAT_PROXY_URL || hasShell || hosted) return false;
  return isPublicHostname(hostname);
}

type PagesOptions = { fetch?: typeof fetch; url?: string };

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

function encodeBase64(text: string) {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

/** A core that chats through the proxy and keeps the files the agent writes. The key never comes to the browser. */
export function createPagesCore(options: PagesOptions = {}): Core {
  const fetchImpl = options.fetch ?? fetch;
  const url = options.url ?? CHAT_PROXY_URL;
  const history: ChannelMessage[] = [];
  const trace: TraceEvent[] = [];
  const files = new Map<string, StoredFile>();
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
    if (method === "files/list") return { files: [...files.keys()], symlinks: [] };
    if (method === "artefacts/read") {
      const path = (params as { path?: string } | undefined)?.path ?? "";
      const file = files.get(path);
      if (!file || !isWrittenArtefact(path)) throw new Error("That artefact is not in this project.");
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
      if (!file) throw new Error("That file is not in this project.");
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
      const file = files.get(path);
      if (!file) throw new Error("That file is not in this project.");
      const size = new TextEncoder().encode(file.body).byteLength;
      if (maxBytes !== undefined && size > maxBytes) return { size };
      return { size, base64: encodeBase64(file.body) };
    }
    if (String(method).endsWith("/list")) return [];
    if (method === "channel/send") {
      const text = (params as { text?: string } | undefined)?.text?.trim() ?? "";
      if (!text) throw new Error("Send a message.");
      if (!url) throw new Error("Chat is not configured.");
      const prior = history
        .filter((message) => message.kind === "say")
        .slice(-15)
        .map((message) => ({
          role: message.from === "user" ? "user" : "assistant",
          content: message.text,
        }));
      const id = crypto.randomUUID();
      const now = Date.now();
      // The channel shows this line before the model answers. The reply is a second event.
      notify("channel/event", {
        kind: "message",
        message: { id, from: "user", to: AGENT, kind: "say", text, time: now },
      });
      notify("channel/event", { kind: "turn", agent: AGENT, working: true });
      // The thinking bubble is a prompt in the trace, the same signal a working agent sends.
      const prompt: TraceEvent = { kind: "prompt", agent: AGENT, text, seq: ++seq, time: now };
      trace.push(prompt);
      notify("trace/event", prompt);
      try {
        const response = await fetchImpl(url, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ messages: [...prior, { role: "user", content: text }] }),
        });
        const payload = (await response.json().catch(() => ({}))) as { text?: string; error?: string };
        if (!response.ok || !payload.text) throw new Error(payload.error || "Blackboard could not reply");
        const written = takeProjectFiles(payload.text);
        for (const file of written.files) remember(file.path, file.body);
        notify("channel/event", {
          kind: "message",
          message: {
            id: crypto.randomUUID(),
            from: AGENT,
            to: "user",
            kind: "say",
            text: written.text || "Done.",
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
