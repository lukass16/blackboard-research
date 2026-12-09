import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { splitFrontmatter } from "../frontmatter.js";
import { type ProfileFile, readProfile } from "../profiles/store.js";

/**
 * ASD-STE100 for channel prompts. The profile file stores the switch.
 * The composed profile does not, so a toggle does not restart the process.
 * The next prompt carries the new text, the same way an edited rules file does.
 */

const TEMPLATE = fileURLToPath(new URL("../../skills/asd-ste100/SKILL.md", import.meta.url));

/** Sent once when the switch turns off, so the old rules do not linger. */
export const STE_OFF =
  "ASD-STE100 is off for your messages. Use your usual voice. These words do not change when you write to the user.";

/** Later turns. The full text was in the first prompt, and a long thread can forget it. */
export const STE_REMINDER =
  "ASD-STE100 reminder: use it for text the user reads. It does not change when you write.";

export type SteRules = { text: string; remind: boolean };

/**
 * Absent means the role default: on for the coordinator, off for everyone else.
 * An explicit `ste:` in the profile wins, including `false` for the coordinator.
 */
export function steEnabled(profile: { ste?: boolean }, coordinator: boolean): boolean {
  if (profile.ste !== undefined) return profile.ste;
  return coordinator;
}

/** Project copy wins, so an edit is what the next turn sees. The package file is the fallback. */
export async function readSteBody(root: string): Promise<string> {
  const copy = path.join(root, ".lilac", "skills", "asd-ste100", "SKILL.md");
  const owned = await readFile(copy, "utf8").catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return undefined;
    throw error;
  });
  const text = owned ?? (await readFile(TEMPLATE, "utf8"));
  return splitFrontmatter(text).body.trim();
}

/**
 * What this member should follow this turn. Empty when STE does not apply.
 * A bad profile is skipped, the same way the session skips it.
 */
export async function steRulesFor(
  root: string,
  member: { name: string; coordinator: boolean },
): Promise<SteRules> {
  let profile: ProfileFile;
  try {
    profile = await readProfile(root, member.name);
  } catch {
    return { text: "", remind: false };
  }
  if (!steEnabled(profile, member.coordinator)) {
    // A missing file is the default. Only an explicit off needs a line, so workers stay quiet.
    return profile.ste === undefined ? { text: "", remind: false } : { text: STE_OFF, remind: false };
  }
  const text = await readSteBody(root).catch(() => "");
  return text ? { text, remind: true } : { text: "", remind: false };
}

/**
 * Full text on the first sight and whenever it changes. A one-line reminder after that, while it stays on.
 * `previous` is the text last sent, not the reminder.
 */
export function stePromptBlock(previous: string | undefined, next: SteRules, first: boolean): string {
  const text = next.text.trim();
  if (previous !== text) {
    if (!text) return "";
    // Blank means this session has not seen STE yet, so there is nothing to replace.
    if (first || !previous) return text;
    return `ASD-STE100 (updated, this replaces the earlier text)\n${text}`;
  }
  return next.remind ? STE_REMINDER : "";
}
