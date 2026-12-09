import { appendFile, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import type { ChannelMessage } from "../protocol.js";

/** Append-only transcript. One JSON object per line. Survives a core restart. */
export const CHANNEL_LOG = path.join(".lilac", "channel.jsonl");

export function isMessage(value: unknown): value is ChannelMessage {
  if (!value || typeof value !== "object") return false;
  const message = value as ChannelMessage;
  return (
    typeof message.id === "string" && typeof message.from === "string" && typeof message.text === "string"
  );
}

/** Messages already on disk, oldest first. A torn last line is skipped. */
export async function loadChannel(root: string): Promise<ChannelMessage[]> {
  const text = await readFile(path.join(root, CHANNEL_LOG), "utf8").catch(() => "");
  const messages: ChannelMessage[] = [];
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try {
      const parsed: unknown = JSON.parse(line);
      if (isMessage(parsed)) messages.push(parsed);
    } catch {
      // A crash can leave a partial line. The lines before it still count.
    }
  }
  return messages;
}

/**
 * Replace the transcript. A rename rewrites `from`, `to`, and `@` mentions.
 * Written beside the file, then renamed, so a crash does not leave a half line.
 */
export async function rewriteChannel(root: string, messages: readonly ChannelMessage[]) {
  const file = path.join(root, CHANNEL_LOG);
  await mkdir(path.dirname(file), { recursive: true });
  const temp = `${file}.tmp`;
  const body = messages.map((message) => JSON.stringify(message)).join("\n");
  await writeFile(temp, body.length > 0 ? `${body}\n` : "");
  await rename(temp, file);
}

/** Add one message. Does not rewrite earlier lines. */
export async function appendChannel(root: string, message: ChannelMessage) {
  const file = path.join(root, CHANNEL_LOG);
  await mkdir(path.dirname(file), { recursive: true });
  await appendFile(file, `${JSON.stringify(message)}\n`);
}
