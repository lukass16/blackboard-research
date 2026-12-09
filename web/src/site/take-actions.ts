/** A thread the reply opened, and one it closed. The chat turns these into channel lines. */
export type OpenedThread = { topic: string; opening: string };
export type ClosedThread = { id: string; summary: string };

/** One reading-list row. The link is optional. */
export type GraphRow = { title: string; url: string; note: string };

/** A knowledge graph the reply created or extended. */
export type OpenedGraph = { name: string; about: string; rows: GraphRow[] };

export type ChatActions = {
  text: string;
  threads: { open: OpenedThread[]; close: ClosedThread[] };
  graphs: OpenedGraph[];
};

const TAG = /<blackboard-(thread|graph)\b([^>]*)>([\s\S]*?)<\/blackboard-\1>/gi;

function attrs(raw: string): Record<string, string> {
  const found: Record<string, string> = {};
  for (const match of raw.matchAll(/([a-z]+)="([^"]*)"/gi)) {
    const key = match[1]?.toLowerCase();
    if (key) found[key] = match[2] ?? "";
  }
  return found;
}

/** A graph or row id: lowercase words, hyphens, nothing that could leave the chat. */
export function graphSlug(raw: string): string | undefined {
  const words =
    raw
      .trim()
      .toLowerCase()
      .match(/[a-z0-9]+/g) ?? [];
  const name = words.join("-").slice(0, 48).replace(/-+$/g, "");
  return name || undefined;
}

function rowsFrom(body: string): GraphRow[] {
  const rows: GraphRow[] = [];
  for (const line of body.split(/\r\n|\n|\r/)) {
    const parts = line.split("|").map((part) => part.trim());
    const title = parts[0] ?? "";
    if (!title) continue;
    const second = parts[1] ?? "";
    const rest = parts.slice(2).join(" | ").trim();
    const url = /^https?:\/\//i.test(second) ? second : "";
    const note = url ? rest : [second, rest].filter(Boolean).join(" | ");
    rows.push({ title, url, note });
  }
  return rows;
}

/**
 * Pull thread and knowledge-graph tags out of an agent reply.
 * The chat keeps the words. The tags become a thread or a graph, never HTML.
 */
export function takeChatActions(reply: string): ChatActions {
  const threads: ChatActions["threads"] = { open: [], close: [] };
  const graphs: OpenedGraph[] = [];
  const text = reply
    .replace(TAG, (_match, kind: string, rawAttrs: string, body: string) => {
      const fields = attrs(rawAttrs);
      const inner = body.trim();
      if (kind.toLowerCase() === "thread") {
        if (fields.status?.toLowerCase() === "closed" && fields.id?.trim())
          threads.close.push({ id: fields.id.trim(), summary: inner });
        else if (fields.topic?.trim()) threads.open.push({ topic: fields.topic.trim(), opening: inner });
        return "";
      }
      const name = graphSlug(fields.name ?? "");
      if (name) graphs.push({ name, about: (fields.about ?? "").trim(), rows: rowsFrom(inner) });
      return "";
    })
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return { text, threads, graphs };
}
