import type { ChannelEvent, ChannelMessage, Methods } from "@lilac/core/protocol";
import { PROTOCOL_VERSION } from "@lilac/core/protocol";
import type { Core } from "../core";
import { CHAT_PROXY_URL } from "./chat-proxy";

const AGENT = "Blackboard";

const member = {
  name: AGENT,
  role: AGENT,
  harness: "opencode" as const,
  provider: "openrouter",
  color: "#e6e6e6",
  coordinator: true,
};

/** Hosts that serve the static site. The CloudFront name works before the custom domain does. */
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

/** A core that only chats. Sends go to the proxy. The key never comes to the browser. */
export function createPagesCore(options: PagesOptions = {}): Core {
  const fetchImpl = options.fetch ?? fetch;
  const url = options.url ?? CHAT_PROXY_URL;
  const history: ChannelMessage[] = [];
  const listeners = new Set<(event: ChannelEvent) => void>();
  const emit = (event: ChannelEvent) => {
    if (event.kind === "message") history.push(event.message);
    for (const listener of listeners) listener(event);
  };

  const call = (async (method: keyof Methods, params?: unknown) => {
    if (method === "health") return { pid: 0, project: "Blackboard", protocol: PROTOCOL_VERSION };
    if (method === "agents/roster") return [member];
    if (method === "agents/list") return ["opencode"];
    if (method === "roster/state") return { edited: false, history: [] };
    if (method === "channel/history") return history.slice();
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
      // The channel shows this line before the model answers. The reply is a second event.
      emit({
        kind: "message",
        message: { id, from: "user", to: AGENT, kind: "say", text, time: Date.now() },
      });
      emit({ kind: "turn", agent: AGENT, working: true });
      try {
        const response = await fetchImpl(url, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ messages: [...prior, { role: "user", content: text }] }),
        });
        const payload = (await response.json().catch(() => ({}))) as { text?: string; error?: string };
        if (!response.ok || !payload.text) throw new Error(payload.error || "Blackboard could not reply");
        emit({
          kind: "message",
          message: {
            id: crypto.randomUUID(),
            from: AGENT,
            to: "user",
            kind: "say",
            text: payload.text,
            time: Date.now(),
          },
        });
        return { id, files: [] };
      } finally {
        emit({ kind: "turn", agent: AGENT, working: false });
      }
    }
    throw new Error(`${method} is not available on the public site`);
  }) as Core["call"];

  const on: Core["on"] = (method, listener) => {
    if (method !== "channel/event") return () => {};
    const wrapped = (event: ChannelEvent) => listener(event as never);
    listeners.add(wrapped);
    return () => listeners.delete(wrapped);
  };

  return { call, on };
}
