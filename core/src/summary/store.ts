import { existsSync } from "node:fs";
import { lstat, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";

/**
 * The project summary: a few lines on what the project is about and where it stands. A person reads it at
 * the top of the Project window, and agents get it in their prompts. It is project state, not a file in the
 * tree, so it lives in `.lilac/` and changes through the core (`summary/write`, the `update_summary` tool).
 */
export const SUMMARY_FILE = path.join(".lilac", "summary.md");
// Short on purpose: a summary, not a log. Detail goes in files and task reports.
export const SUMMARY_LIMIT = 1500;

/** The summary text, or "" before anyone wrote one. */
export async function readSummary(root: string) {
  return (await readFile(path.join(root, SUMMARY_FILE), "utf8").catch(() => "")).trim();
}

/** Replace the summary. A text over the limit is refused with a reason an agent can act on. */
export async function writeSummary(root: string, text: string) {
  const next = text.trim();
  if (next.length > SUMMARY_LIMIT)
    throw new Error(
      `The summary would be ${next.length} characters; the limit is ${SUMMARY_LIMIT}. Shorten it and put the detail in a file or a task report.`,
    );
  const file = path.join(root, SUMMARY_FILE);
  await mkdir(path.dirname(file), { recursive: true });
  // Written whole and renamed, so a reader never sees half a summary.
  await writeFile(`${file}.tmp`, next ? `${next}\n` : "");
  await rename(`${file}.tmp`, file);
  return next;
}

// Older projects started with this NOTES.md. Lines from it alone say nothing worth adopting.
const STARTER_NOTES = new Set([
  "The running summary of this project. You and the agents keep it short; long output goes in files,",
  "linked from here.",
]);

/**
 * Older projects kept their summary in `NOTES.md`. A project with no summary yet adopts that file's text
 * when it is a plain file that fits the limit and holds more than the old template. The file itself stays.
 */
export async function adoptNotes(root: string) {
  if (existsSync(path.join(root, SUMMARY_FILE))) return false;
  const file = path.join(root, "NOTES.md");
  // A symlink, a folder or a large file is not a summary; leave it to the person.
  const stat = await lstat(file).catch(() => undefined);
  if (!stat?.isFile() || stat.size > SUMMARY_LIMIT * 4) return false;
  const text = (await readFile(file, "utf8")).trim();
  const own = text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#") && !STARTER_NOTES.has(line));
  if (own.length === 0 || text.length > SUMMARY_LIMIT) return false;
  await writeSummary(root, text);
  return true;
}
