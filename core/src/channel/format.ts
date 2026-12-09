import type { ChannelEvent, ChannelMessage, RosterMember } from "../protocol.js";

const reset = "\x1b[0m";
const dim = "\x1b[2m";
const noticeAnsi = "\x1b[33m";
const addAnsi = "\x1b[32m";
const delAnsi = "\x1b[31m";

/**
 * Code style, shared by the web Code view and `lilac chat`.
 * A line is spans plus an indent. The web paints the spans. The CLI prints the same spans as ANSI.
 * Agent identity is a colored `● Name`. Prose stays plain. A tool is `⏺ Name(args)` with an indented result.
 */

export type CodeTone = "text" | "dim" | "prompt" | "mark" | "name" | "tool" | "add" | "del" | "notice";

export type CodeSpan = {
  text: string;
  tone: CodeTone;
  /** Roster hex for the mark and the name. Absent on prose. */
  color?: string;
};

export type CodeLine = {
  /** Spaces before the spans. A tool result uses 2. */
  indent: number;
  spans: CodeSpan[];
};

/** Hex `#rrggbb` to 24-bit foreground ANSI. */
export function ansiColor(hex: string) {
  const match = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!match) return "";
  const value = Number.parseInt(match[1], 16);
  const r = (value >> 16) & 0xff;
  const g = (value >> 8) & 0xff;
  const b = value & 0xff;
  return `\x1b[38;2;${r};${g};${b}m`;
}

/** Roster name → ANSI prefix for that member's lines. Lookup is case-insensitive, same as routing. */
export function colorByName(roster: RosterMember[]) {
  const colors = new Map<string, string>();
  for (const member of roster) {
    const color = ansiColor(member.color);
    colors.set(member.name, color);
    colors.set(member.name.toLowerCase(), color);
  }
  colors.set("user", dim);
  colors.set("channel", noticeAnsi);
  return colors;
}

function memberColor(roster: readonly RosterMember[], name: string): string | undefined {
  return roster.find((member) => member.name.toLowerCase() === name.toLowerCase())?.color;
}

/** `@Name` at the start of a line takes that member's color. The rest of the line stays plain. */
function mentionSpans(line: string, roster: readonly RosterMember[]): CodeSpan[] {
  const match = /^@(\S+)/.exec(line);
  if (!match) return [{ text: line, tone: "text" }];
  const token = match[1].replace(/[.,:;!?]+$/u, "");
  const color = token ? memberColor(roster, token) : undefined;
  if (!color || !token) return [{ text: line, tone: "text" }];
  const colored = `@${token}`;
  const rest = line.slice(colored.length);
  const spans: CodeSpan[] = [{ text: colored, tone: "name", color }];
  if (rest) spans.push({ text: rest, tone: "text" });
  return spans;
}

/** Line-start `@name` mentions get the member's color; other text stays plain. */
export function paintMentions(text: string, colors: Map<string, string>) {
  return text
    .split("\n")
    .map((line) => {
      const match = /^@(\S+)/.exec(line);
      if (!match) return line;
      const token = match[1].replace(/[.,:;!?]+$/u, "");
      const prefix = colors.get(token) ?? colors.get(token.toLowerCase());
      if (!prefix || !token) return line;
      const colored = `@${token}`;
      return `${prefix}${colored}${reset}${line.slice(colored.length)}`;
    })
    .join("\n");
}

const TONE_ANSI: Record<CodeTone, string> = {
  text: "",
  dim: dim,
  prompt: dim,
  mark: "",
  name: "",
  tool: dim,
  add: addAnsi,
  del: delAnsi,
  notice: dim,
};

/** The CLI rendering of code lines. Color codes wrap only the spans that carry a tone or a roster hex. */
export function renderAnsi(lines: CodeLine[]): string {
  return lines
    .map((line) => {
      const body = line.spans
        .map((span) => {
          const open = (span.color ? ansiColor(span.color) : "") || TONE_ANSI[span.tone];
          return open ? `${open}${span.text}${reset}` : span.text;
        })
        .join("");
      return `${" ".repeat(line.indent)}${body}`;
    })
    .join("\n");
}

/** One user prompt. `>` marks the prose. The addressee sits on the line above it, so a wrap cannot glue them. */
export function userLines(text: string, to: string | undefined, roster: readonly RosterMember[]): CodeLine[] {
  const lines: CodeLine[] = [];
  if (to && to !== "user") {
    lines.push({
      indent: 0,
      spans: [
        { text: "> ", tone: "prompt" },
        { text: "to ", tone: "dim" },
        { text: `@${to}`, tone: "name", color: memberColor(roster, to) },
      ],
    });
  }
  const parts = text.split("\n");
  parts.forEach((part, index) => {
    const spans = mentionSpans(part, roster);
    if (index === 0) lines.push({ indent: 0, spans: [{ text: "> ", tone: "prompt" }, ...spans] });
    else lines.push({ indent: 2, spans });
  });
  return lines;
}

/** One agent turn. The name is the only colored identity. Prose is the following lines, unindented. */
export function agentLines(
  name: string,
  text: string,
  options: { color?: string; to?: string; doneWhen?: string; roster?: readonly RosterMember[] },
): CodeLine[] {
  const roster = options.roster ?? [];
  const head: CodeSpan[] = [
    { text: "● ", tone: "mark", color: options.color },
    { text: name, tone: "name", color: options.color },
  ];
  if (options.to && options.to !== "user") {
    head.push(
      { text: "  to ", tone: "dim" },
      { text: `@${options.to}`, tone: "name", color: memberColor(roster, options.to) },
    );
  }
  const lines: CodeLine[] = [
    { indent: 0, spans: head },
    ...text.split("\n").map((part) => ({ indent: 0, spans: mentionSpans(part, roster) })),
  ];
  if (options.doneWhen) {
    lines.push({ indent: 0, spans: [{ text: `done when ${options.doneWhen}`, tone: "dim" }] });
  }
  return lines;
}

/** `⏺ Read(src/fit.py)`, then the result indented under it when the caller has a body. */
export function toolLines(label: string, body?: string): CodeLine[] {
  const lines: CodeLine[] = [
    {
      indent: 0,
      spans: [
        { text: "⏺ ", tone: "tool" },
        { text: label, tone: "tool" },
      ],
    },
  ];
  if (!body) return lines;
  for (const part of body.split("\n")) lines.push({ indent: 2, spans: [{ text: part, tone: "dim" }] });
  return lines;
}

/** `⏺ Edit(NOTES.md) +1 -1`. Counts stay on the tool line. */
export function editLines(name: string, added: number, removed: number): CodeLine[] {
  return [
    {
      indent: 0,
      spans: [
        { text: "⏺ ", tone: "tool" },
        { text: `Edit(${name}) `, tone: "tool" },
        { text: `+${added}`, tone: "add" },
        { text: " ", tone: "text" },
        { text: `-${removed}`, tone: "del" },
      ],
    },
  ];
}

/** Live work. The same `● Name` prefix, then the activity sentence in dim. */
export function workingLines(name: string, line: string, color?: string): CodeLine[] {
  return [
    {
      indent: 0,
      spans: [
        { text: "● ", tone: "mark", color },
        { text: name, tone: "name", color },
        { text: `  ${line}`, tone: "dim" },
      ],
    },
  ];
}

/** What an agent is asking to run. The web adds the answer buttons after this line. */
export function approvalLines(agent: string, title: string, color?: string): CodeLine[] {
  return [
    {
      indent: 0,
      spans: [
        { text: "● ", tone: "mark", color },
        { text: agent, tone: "name", color },
        { text: `  wants to ${title}`, tone: "text" },
      ],
    },
  ];
}

/** Queue sentence shared with the web Chat view. */
export function queueText(agent: string, waiting: number): string {
  const noun = waiting === 1 ? "message" : "messages";
  return `Queued for @${agent} (${waiting} ${noun}) until they are idle.`;
}

export function noticeLines(text: string): CodeLine[] {
  return [{ indent: 0, spans: [{ text, tone: "notice" }] }];
}

/** Channel message → code lines. Notices stay one dim line. The user gets a prompt. Everyone else gets `● Name`. */
export function messageLines(message: ChannelMessage, roster: readonly RosterMember[]): CodeLine[] {
  if (message.kind === "notice" || message.from === "channel") return noticeLines(message.text);
  if (message.kind === "thread") {
    const who = message.audience?.map((name) => `@${name}`).join(", ");
    return noticeLines(
      message.threadStatus === "closed"
        ? `thread closed: ${message.text}`
        : `thread opened: ${message.text}${who ? ` (${who})` : ""}`,
    );
  }
  if (message.from === "user") return userLines(message.text, message.to, roster);
  return agentLines(message.from, message.text, {
    color: memberColor(roster, message.from),
    to: message.to,
    doneWhen: message.doneWhen,
    roster,
  });
}

/** One `channel/event` as code lines. The hop line is only the count. The engine writes "waiting for you" itself. */
export function eventLines(event: ChannelEvent, roster: readonly RosterMember[]): CodeLine[] {
  if (event.kind === "message") return messageLines(event.message, roster);
  if (event.kind === "queue") {
    return noticeLines(queueText(event.agent, event.waiting));
  }
  // Who is working in which thread is for the sidebar. The terminal has no line for it.
  if (event.kind === "turn") return [];
  return noticeLines(`hop ${event.hops}/${event.cap}`);
}

/** ANSI for one channel event. `lilac chat` writes this string. */
export function formatEvent(event: ChannelEvent, roster: readonly RosterMember[]): string {
  return renderAnsi(eventLines(event, roster));
}

/** ANSI for one message. Same lines as the web Code view. */
export function formatMessage(message: ChannelMessage, roster: readonly RosterMember[]): string {
  return renderAnsi(messageLines(message, roster));
}
