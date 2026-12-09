/**
 * What the composer shows for a draft, derived from the text.
 * A line-start `@` list is a mention, the same rule the channel routes on.
 * Tags, the placeholder, and the compact pane all read this module so the row does not invent a second copy.
 */
import { parseMentionRun } from "@lilac/core/mentions";

/** Roster fields the draft row needs. The channel member is wider than this. */
export type DraftMember = { name: string; coordinator: boolean; color: string };

/** One chip on the composer row. `multi` replaces the list once four agents are named. */
export type AddresseeTag =
  | { kind: "member"; name: string; lead: boolean; color: string; removable: boolean }
  | { kind: "multi"; count: number; names: string[]; removable: true };

/** Past this many named agents the row collapses to one chip. */
export const ADDRESSEE_TAG_LIMIT = 3;

/** Chat pane narrower than this keeps the input and send, and hides the controls. */
export const COMPOSER_COMPACT_WIDTH = 440;

/** Chat pane shorter than this keeps the input and send, and hides the controls. */
export const COMPOSER_COMPACT_HEIGHT = 200;

export const FULL_PLACEHOLDER = "Message the channel (@ to mention)";
export const COMPACT_PLACEHOLDER = "Message the channel";
export const NO_AGENT_PLACEHOLDER = "No agent yet. Add one below to start chatting.";

function memberNamed(members: readonly DraftMember[], name: string): DraftMember | undefined {
  const key = name.toLowerCase();
  return members.find((member) => member.name.toLowerCase() === key);
}

/** True when a line starts with `@`, even if that name is not on the roster. */
export function hasTypedMention(text: string): boolean {
  return text.split(/\r\n|\n|\r/).some((line) => parseMentionRun(line) !== undefined);
}

/** Line-start `@` hits, in order, duplicates dropped. Names match the roster's spelling. */
export function mentionNames(text: string, members: readonly { name: string }[]): string[] {
  const seen = new Set<string>();
  const found: string[] = [];
  for (const line of text.split(/\r\n|\n|\r/)) {
    const run = parseMentionRun(line);
    if (!run) continue;
    for (const mentioned of run.names) {
      const member = members.find((item) => item.name.toLowerCase() === mentioned.toLowerCase());
      if (!member || seen.has(member.name)) continue;
      seen.add(member.name);
      found.push(member.name);
    }
  }
  return found;
}

/**
 * Chips for the current selection, in that order.
 * An empty selection shows the coordinator. More than three names become one multi chip.
 * The lone coordinator chip has no ×. Any other chip deselects.
 */
export function addresseeTags(names: readonly string[], members: readonly DraftMember[]): AddresseeTag[] {
  if (members.length === 0) return [];
  const seen = new Set<string>();
  const found: DraftMember[] = [];
  for (const name of names) {
    const member = memberNamed(members, name);
    if (!member || seen.has(member.name)) continue;
    seen.add(member.name);
    found.push(member);
  }
  if (found.length === 0) {
    const lead = members.find((member) => member.coordinator) ?? members[0];
    if (!lead) return [];
    return [{ kind: "member", name: lead.name, lead: lead.coordinator, color: lead.color, removable: false }];
  }
  if (found.length > ADDRESSEE_TAG_LIMIT) {
    return [
      { kind: "multi", count: found.length, names: found.map((member) => member.name), removable: true },
    ];
  }
  const loneLead = found.length === 1 && found[0]?.coordinator === true;
  return found.map((member) => ({
    kind: "member",
    name: member.name,
    lead: member.coordinator,
    color: member.color,
    removable: !loneLead,
  }));
}

/** Chips implied by the draft alone. No mention is the coordinator. */
export function draftAddressees(text: string, members: readonly DraftMember[]): AddresseeTag[] {
  return addresseeTags(mentionNames(text, members), members);
}

/**
 * What `channel/send` should see.
 * A typed line-start `@` is the whole address list, so chips are ignored.
 * With no `@`, a lone coordinator stays plain text and anyone else is a line-start mention.
 */
export function addressedDraft(text: string, to: readonly string[], coordinator?: string): string {
  const trimmed = text.trim();
  if (hasTypedMention(trimmed)) return trimmed;
  if (to.length === 0) return trimmed;
  if (to.length === 1 && to[0] === coordinator) return trimmed;
  if (!trimmed) return to.map((name) => `@${name}`).join("\n");
  return to.map((name) => `@${name}\n${trimmed}`).join("\n");
}

/**
 * Drop line-start `@` names. Omit `name` to drop every one on the line.
 * The words after the list stay, so the rest of the draft still sends.
 * A line that was only the mention is removed.
 */
export function removeLineMention(text: string, name?: string): string {
  const ending = text.includes("\r\n") ? "\r\n" : "\n";
  const lines = text.split(/\r\n|\n|\r/).flatMap((line) => {
    const run = parseMentionRun(line);
    if (!run) return [line];
    const kept =
      name === undefined ? [] : run.names.filter((item) => item.toLowerCase() !== name.toLowerCase());
    if (name !== undefined && kept.length === run.names.length) return [line];
    if (kept.length === 0) return run.rest ? [run.rest] : [];
    const head = kept.map((item) => `@${item}`).join(", ");
    return [run.rest ? `${head} ${run.rest}` : head];
  });
  return lines.join(ending);
}

/** True when the chat pane is too narrow or too short for the controls row. */
export function composerCompact(width: number, height: number): boolean {
  return width < COMPOSER_COMPACT_WIDTH || height < COMPOSER_COMPACT_HEIGHT;
}

/**
 * Placeholder for the draft. Compact drops the mention hint. No roster keeps the empty-state line.
 * `quoteHint` is the Ctrl+L line, shown only while the controls row is visible.
 */
export function composerPlaceholder(noAgent: boolean, compact: boolean, quoteHint?: string): string {
  if (noAgent) return NO_AGENT_PLACEHOLDER;
  if (compact || !quoteHint) return compact ? COMPACT_PLACEHOLDER : FULL_PLACEHOLDER;
  return `${FULL_PLACEHOLDER} · ${quoteHint}`;
}
