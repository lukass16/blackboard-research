import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { splitFrontmatter } from "../frontmatter.js";

/** Shared channel rules for every agent. Committed under `.lilac/rules/`. */
export const RULES_FILE = path.join(".lilac", "rules", "SKILL.md");

// Template copied into a project the first time lilac opens or scaffolds it.
const TEMPLATE = fileURLToPath(new URL("../../rules/SKILL.md", import.meta.url));

/** `metadata.version` of a lilac rules file. A copy from before versions existed is 1. */
function rulesVersion(text: string) {
  const { frontmatter } = splitFrontmatter(text);
  if (!/^name:\s*lilac-channel-rules\s*$/m.test(frontmatter)) return undefined;
  return Number(/^\s+version:\s*"?(\d+)"?\s*$/m.exec(frontmatter)?.[1] ?? 1);
}

/**
 * Ensure `.lilac/rules/SKILL.md` exists and is not an older lilac copy, which would teach agents
 * routing that no longer holds. A file that is not lilac's (no `lilac-channel-rules` name) is never touched.
 * An upgraded copy is kept beside it as `SKILL.previous.md`, in case it had local edits.
 */
export async function ensureRules(root: string) {
  const file = path.join(root, RULES_FILE);
  const existing = await readFile(file, "utf8").catch(() => undefined);
  if (existing !== undefined) {
    const template = await readFile(TEMPLATE, "utf8");
    const version = rulesVersion(existing);
    if (version === undefined || version >= (rulesVersion(template) ?? 1)) return;
    await writeFile(path.join(path.dirname(file), "SKILL.previous.md"), existing);
    await writeFile(file, template);
    return;
  }
  await mkdir(path.dirname(file), { recursive: true });
  await copyFile(TEMPLATE, file);
}

/** Body text injected into every agent session (frontmatter stays on disk only). */
export async function readRules(root: string): Promise<string | undefined> {
  const text = await readFile(path.join(root, RULES_FILE), "utf8").catch(() => undefined);
  if (!text) return undefined;
  const { body } = splitFrontmatter(text);
  return body.trim() || undefined;
}
