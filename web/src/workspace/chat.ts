/** A file the user attached to a prompt, or that a card in the transcript points at. */
export type ChatFile = {
  name: string;
  /** Project-relative path. Absent for a file picked from the user's disk. */
  path?: string;
  bytes: number;
};

/**
 * Attachments sent with each prompt, in send order. Keyed by the prompt text the trace stores
 * (the `@agent` prefix already removed), so a repeated prompt keeps its own cards.
 */
export type AttachmentLog = Record<string, ChatFile[][]>;

export function rememberAttachments(log: AttachmentLog, text: string, files: ChatFile[]): AttachmentLog {
  if (files.length === 0) return log;
  return { ...log, [text]: [...(log[text] ?? []), files] };
}

/** The nth time this prompt was sent. `index` is 0 for the first turn with that text. */
export function filesForPrompt(log: AttachmentLog, text: string, index: number): ChatFile[] {
  return log[text]?.[index] ?? [];
}

/** The prompt text the core records. A leading `@name` picks the agent and is not part of the prompt. */
export function tracedPrompt(addressed: string): string {
  return addressed.match(/^@\S+\s*([\s\S]*)$/)?.[1] ?? addressed;
}

/** Short type pill on an attachment card. `report.pdf` is `PDF`. A name with no suffix is `FILE`. */
export function typeBadge(name: string): string {
  const dot = name.lastIndexOf(".");
  if (dot <= 0 || dot === name.length - 1) return "FILE";
  return name.slice(dot + 1, dot + 5).toUpperCase();
}

/** Byte size the way the attachment card reads it: `1.1MB`, `12KB`, `400B`. */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "0B";
  const kb = 1024;
  const mb = kb * 1024;
  if (bytes < kb) return `${Math.round(bytes)}B`;
  const amount = bytes < mb ? bytes / kb : bytes / mb;
  const unit = bytes < mb ? "KB" : "MB";
  const rounded = amount < 10 ? amount.toFixed(1) : String(Math.round(amount));
  return `${rounded.endsWith(".0") ? rounded.slice(0, -2) : rounded}${unit}`;
}

/** Last path segment, for a diff chip's filename. */
export function fileName(path: string): string {
  return path.split(/[/\\]/).findLast((part) => part.length > 0) ?? path;
}

/** Keep the start and the end of a long path. Short names stay whole. */
export function middleEllipsis(text: string, max = 42): string {
  if (text.length <= max) return text;
  const keep = max - 1;
  const head = Math.ceil(keep / 2);
  const tail = keep - head;
  return `${text.slice(0, head)}…${text.slice(text.length - tail)}`;
}

/** A clock on a message. Preview fixtures use tiny numbers, which are not a time. */
export function messageClock(time: number, now = Date.now()): string | undefined {
  if (time < 1_000_000_000_000) return;
  return relativeTime(time, now);
}

/** "now", "5m", "3h", "2d": how long ago, in the fewest characters. For sidebar rows. */
export function shortAgo(time: number, now = Date.now()): string {
  const minutes = Math.floor((now - time) / 60_000);
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes}m`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)}h`;
  return `${Math.floor(minutes / 1440)}d`;
}

/** "2 hours ago" under a message. `time` is the prompt's timestamp in ms. */
export function relativeTime(time: number, now = Date.now()): string {
  const minutes = Math.round(Math.max(0, now - time) / 60000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return minutes === 1 ? "1 minute ago" : `${minutes} minutes ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return hours === 1 ? "1 hour ago" : `${hours} hours ago`;
  const days = Math.round(hours / 24);
  return days === 1 ? "1 day ago" : `${days} days ago`;
}
