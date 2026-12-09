import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { renameMemory } from "../memory/store.js";
import type { ProjectConfig } from "../project.js";
import { type AgentDraft, type ChannelMessage, type RosterMember, unusedAgentColor } from "../protocol.js";
import type { Repo } from "../research/git.js";
import { rewriteChannel } from "./log.js";
import { rosterFromConfig } from "./roster.js";
import { agentSlug, renameAgentCheckout } from "./worktrees.js";

/**
 * Replace one roster member. `rosterFromConfig` is the check: a bad name, a duplicate, or an
 * effort the harness cannot use throws before anything is written.
 */
export function applyAgentEdit(
  members: readonly RosterMember[],
  name: string,
  draft: AgentDraft,
): RosterMember[] {
  const index = members.findIndex((member) => member.name.toLowerCase() === name.toLowerCase());
  if (index < 0) throw new Error(`No agent ${name}`);
  const current = members[index];
  if (!current) throw new Error(`No agent ${name}`);
  const nextName = draft.name.trim();
  const next: RosterMember = {
    name: nextName,
    role: draft.role?.trim() || nextName,
    harness: draft.harness,
    ...(draft.provider?.trim() ? { provider: draft.provider.trim() } : {}),
    ...(draft.model?.trim() ? { model: draft.model.trim() } : {}),
    ...(draft.effort ? { effort: draft.effort } : {}),
    color: draft.color?.trim() || current.color,
    coordinator: current.coordinator,
  };
  return rosterFromConfig({
    agent: members.map((member, i) => (i === index ? next : member)),
  });
}

/**
 * Append a worker. The name goes through the same mention check as an edit.
 * Color falls back to a swatch no one else uses. The worktree is not created here.
 */
export function applyAgentCreate(members: readonly RosterMember[], draft: AgentDraft): RosterMember[] {
  const name = draft.name.trim();
  const member: RosterMember = {
    name,
    role: draft.role?.trim() || name,
    harness: draft.harness,
    ...(draft.provider?.trim() ? { provider: draft.provider.trim() } : {}),
    ...(draft.model?.trim() ? { model: draft.model.trim() } : {}),
    ...(draft.effort ? { effort: draft.effort } : {}),
    color: draft.color?.trim() || unusedAgentColor(members.map((item) => item.color)),
    coordinator: false,
  };
  return rosterFromConfig({ agent: [...members, member] });
}

/** Drop one worker. The coordinator stays, because the channel needs exactly one. */
export function applyAgentRemove(members: readonly RosterMember[], name: string): RosterMember[] {
  const member = members.find((item) => item.name.toLowerCase() === name.toLowerCase());
  if (!member) throw new Error(`No agent ${name}`);
  if (member.coordinator) throw new Error("The coordinator cannot be removed");
  return rosterFromConfig({
    agent: members.filter((item) => item.name.toLowerCase() !== name.toLowerCase()),
  });
}

/** A new process is required when the launch or the checkout directory changes. */
export function launchChanged(before: RosterMember, after: RosterMember): boolean {
  return (
    before.harness !== after.harness ||
    (before.provider ?? "") !== (after.provider ?? "") ||
    (before.model ?? "") !== (after.model ?? "") ||
    (before.effort ?? "") !== (after.effort ?? "") ||
    agentSlug(before.name) !== agentSlug(after.name)
  );
}

const MENTION = /^@(\S+)(.*)$/;
const TRAILING = /[.,:;!?]+$/u;

/** `@Name` at the start of a line. That is the mention the channel routes. */
export function renameMentions(text: string, from: string, to: string): string {
  if (from.toLowerCase() === to.toLowerCase() && from === to) return text;
  const key = from.toLowerCase();
  return text
    .split(/\r\n|\n|\r/)
    .map((line) => {
      const match = MENTION.exec(line);
      if (!match) return line;
      const raw = match[1] ?? "";
      const mentioned = raw.replace(TRAILING, "");
      if (mentioned.toLowerCase() !== key) return line;
      return `@${to}${raw.slice(mentioned.length)}${match[2] ?? ""}`;
    })
    .join("\n");
}

/** `from` / `to` and line-start `@` mentions follow a rename. Message ids stay, so the UI can refresh. */
export function renameChannelMessages(
  messages: readonly ChannelMessage[],
  from: string,
  to: string,
): ChannelMessage[] {
  if (from === to) return messages.map((message) => ({ ...message }));
  const key = from.toLowerCase();
  return messages.map((message) => ({
    ...message,
    from: message.from.toLowerCase() === key ? to : message.from,
    to: message.to.toLowerCase() === key ? to : message.to,
    text: renameMentions(message.text, from, to),
    audience: message.audience?.map((name) => (name.toLowerCase() === key ? to : name)),
  }));
}

/** Rewrite `[[agent]]` tables and leave every other table, including comments, as written. */
export function writeRosterToml(toml: string, members: readonly RosterMember[]): string {
  const lines = toml.split("\n");
  if (lines.at(-1) === "") lines.pop();
  const ranges: Array<[number, number]> = [];
  let start = -1;
  const close = (at: number) => {
    if (start < 0) return;
    ranges.push([start, at]);
    start = -1;
  };
  for (let index = 0; index <= lines.length; index++) {
    const kind = index === lines.length ? "table" : headerKind(lines[index] ?? "");
    if (!kind) continue;
    if (kind === "agent") {
      close(index);
      start = index;
    } else close(index);
  }
  const rendered = members.map(renderMember).join("\n\n");
  if (ranges.length === 0) {
    const body = lines.join("\n");
    const sep = body === "" ? "" : "\n\n";
    return `${body}${sep}${rendered}\n`;
  }
  const next = [...lines];
  for (const [from, to] of [...ranges].reverse()) next.splice(from, to - from);
  next.splice(ranges[0][0], 0, ...rendered.split("\n"));
  return `${next
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/^\n+/, "")}\n`;
}

function headerKind(line: string): "agent" | "table" | undefined {
  const trimmed = line.trim();
  if (!trimmed || trimmed.startsWith("#")) return;
  if (/^\[\[agent\]\]\s*(#.*)?$/.test(trimmed)) return "agent";
  if (/^\[[^[\]]+\]\s*(#.*)?$/.test(trimmed)) return "table";
  return;
}

function renderMember(member: RosterMember): string {
  const lines = [
    "[[agent]]",
    `name = ${quote(member.name)}`,
    `role = ${quote(member.role)}`,
    `harness = ${quote(member.harness)}`,
  ];
  if (member.provider) lines.push(`provider = ${quote(member.provider)}`);
  if (member.model) lines.push(`model = ${quote(member.model)}`);
  if (member.effort) lines.push(`effort = ${quote(member.effort)}`);
  lines.push(`color = ${quote(member.color)}`);
  lines.push(`coordinator = ${member.coordinator}`);
  return lines.join("\n");
}

function quote(value: string) {
  return JSON.stringify(value);
}

export type EditableChannel = {
  busy(name: string): boolean;
  settled(): Promise<void>;
  history(): ChannelMessage[];
  retarget(from: string, member: RosterMember, fresh: boolean): void;
  replaceRoster(next: RosterMember[]): void;
  roster(): RosterMember[];
};

type RosterFile = {
  root: string;
  config: ProjectConfig;
};

/**
 * Persist one edit. The worktree move happens before the toml write, and is moved back if the write fails,
 * so a failed save does not leave the checkout under a name the roster does not use.
 */
export async function saveAgentEdit(input: {
  project: RosterFile;
  repo: Repo;
  channel: EditableChannel;
  sessions: { drop(name: string): Promise<void> };
  permissions: { renameMember(from: string, to: string): Promise<void> };
  trace: { renameAgent(from: string, to: string): void };
  /** True while the chat is synced: shared history cannot be rewritten, so a rename is refused. */
  synced?: () => boolean;
  name: string;
  draft: AgentDraft;
}): Promise<RosterMember[]> {
  if (input.synced?.() && input.draft.name.trim().toLowerCase() !== input.name.toLowerCase())
    throw new Error("Agents cannot be renamed while the chat is synced. Turn sync off first.");
  if (input.channel.busy(input.name))
    throw new Error(`${input.name} is in a turn. Wait for it to finish, then edit.`);
  await input.channel.settled();
  const current = input.channel.roster();
  const before = current.find((member) => member.name.toLowerCase() === input.name.toLowerCase());
  if (!before) throw new Error(`No agent ${input.name}`);
  const next = applyAgentEdit(current, input.name, input.draft);
  const after = next.find((member) => member.name.toLowerCase() === input.draft.name.trim().toLowerCase());
  if (!after) throw new Error(`No agent ${input.draft.name}`);
  const file = path.join(input.project.root, "lilac.toml");
  const previousToml = await readFile(file, "utf8").catch(() => "");
  const previousAgent = input.project.config.agent;
  const toml = writeRosterToml(previousToml, next);
  const renamed = before.name !== after.name;
  const messages = renamed
    ? renameChannelMessages(input.channel.history(), before.name, after.name)
    : undefined;
  if (renamed) await renameAgentCheckout(input.repo, before.name, after.name);
  try {
    await writeFile(file, toml);
    input.project.config.agent = next;
    if (messages) await rewriteChannel(input.project.root, messages);
  } catch (error) {
    input.project.config.agent = previousAgent;
    if (renamed) await renameAgentCheckout(input.repo, after.name, before.name).catch(() => {});
    await writeFile(file, previousToml).catch(() => {});
    throw error;
  }
  const fresh = launchChanged(before, after);
  input.channel.retarget(before.name, after, fresh);
  if (fresh) await input.sessions.drop(after.name);
  if (renamed) {
    await renameMemory(input.project.root, before.name, after.name);
    await input.permissions.renameMember(before.name, after.name);
    input.trace.renameAgent(before.name, after.name);
  }
  return input.channel.roster();
}

/** Write a new worker into `lilac.toml`. The checkout waits until that agent is asked to work. */
export async function saveAgentCreate(input: {
  project: RosterFile;
  channel: EditableChannel;
  draft: AgentDraft;
}): Promise<RosterMember[]> {
  await input.channel.settled();
  const next = applyAgentCreate(input.channel.roster(), input.draft);
  await writeRosterFile(input.project, next);
  input.channel.replaceRoster(next);
  return input.channel.roster();
}

/**
 * Archive a worker: the roster row goes, the session closes, the git checkout stays.
 * The coordinator is refused. A turn in progress is refused, so a lane is not cut in half.
 */
export async function saveAgentRemove(input: {
  project: RosterFile;
  channel: EditableChannel;
  sessions: { drop(name: string): Promise<void> };
  name: string;
}): Promise<RosterMember[]> {
  if (input.channel.busy(input.name))
    throw new Error(`${input.name} is in a turn. Wait for it to finish, then remove.`);
  await input.channel.settled();
  const next = applyAgentRemove(input.channel.roster(), input.name);
  await writeRosterFile(input.project, next);
  input.channel.replaceRoster(next);
  await input.sessions.drop(input.name);
  return input.channel.roster();
}

/** Replace `[[agent]]` tables. A failed write puts the previous file and config back. */
async function writeRosterFile(project: RosterFile, next: readonly RosterMember[]) {
  const file = path.join(project.root, "lilac.toml");
  const previousToml = await readFile(file, "utf8").catch(() => "");
  const previousAgent = project.config.agent;
  try {
    await writeFile(file, writeRosterToml(previousToml, next));
    project.config.agent = next.map((member) => ({ ...member }));
  } catch (error) {
    project.config.agent = previousAgent;
    await writeFile(file, previousToml).catch(() => {});
    throw error;
  }
}
