import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { splitFrontmatter } from "./frontmatter.js";
import type { Project } from "./project.js";
import type { QuestionCommit } from "./protocol.js";
import type { Research } from "./research/tree.js";

/**
 * The project map: a short Markdown index of notes, questions, and recent work.
 * It lives at `.lilac/map.md` (hidden working memory) and is what the agent is shown.
 * Short on purpose. The same attention limit applies to the agent.
 */

export const MAP_FILE = ".lilac/map.md";

const GIST_MAX = 96;
const FILES_MAX = 20;
const QUESTIONS_MAX = 8;
const RECENT_MAX = 6;

export async function renderProjectMap(
  root: string,
  files: string[],
  research: Research,
  folders: string[] = [],
): Promise<string> {
  const notes = files.filter((file) => file.endsWith(".md"));
  const others = files.filter((file) => !file.endsWith(".md"));
  const ordered = [...notes, ...others];
  // Search skips a directory link, so the index names the folder the tree shows.
  const fileLines = folders.map(
    (folder) => `- \`${folder}/\` — Directory link. It is a folder in this project.`,
  );
  for (const relative of ordered.slice(0, FILES_MAX)) {
    const text = await readFile(path.join(root, relative), "utf8").catch(() => "");
    fileLines.push(`- \`${relative}\` — ${gist(relative, text)}`);
  }
  if (ordered.length > FILES_MAX) fileLines.push(`- … and ${ordered.length - FILES_MAX} more`);
  if (fileLines.length === 0) fileLines.push("- No files yet.");

  const questions = await research.listQuestions();
  const questionLines: string[] = [];
  const recent: Array<{ date: string; line: string }> = [];
  for (const question of questions.slice(0, QUESTIONS_MAX)) {
    const detail = await research.getQuestion(question.id);
    const summary = clip(detail.question.summary, GIST_MAX);
    questionLines.push(`- ${detail.question.status} · \`${detail.question.id}\` — ${summary}`);
    for (const { task, findings } of detail.tasks) {
      const revealed = findings.map((finding) => finding.summary).join(" ");
      const detailLine = revealed ? `${task.summary} ${revealed}` : task.summary;
      questionLines.push(`  - ${task.status} · \`${task.id}\` — ${clip(detailLine, 160)}`);
    }
    for (const commit of await research.history(question.id)) recent.push(activity(commit));
  }
  if (questions.length > QUESTIONS_MAX)
    questionLines.push(`- … and ${questions.length - QUESTIONS_MAX} more`);
  if (questionLines.length === 0) questionLines.push("- No questions yet.");

  recent.sort((a, b) => b.date.localeCompare(a.date));
  const recentLines = recent.slice(0, RECENT_MAX).map((item) => `- ${item.line}`);
  if (recentLines.length === 0) recentLines.push("- No commits yet.");

  return [
    "# Project map",
    "",
    "Index of this project. The agent is given this text, and can read `.lilac/map.md` again. Reuse a question listed here when it already asks this.",
    "",
    "## Files",
    "",
    ...fileLines,
    "",
    "## Questions",
    "",
    ...questionLines,
    "",
    "## Recent",
    "",
    ...recentLines,
    "",
  ].join("\n");
}

/** Keep the hidden file current, and tell the UI when the text changes. */
export function openMap(project: Project, research: Research) {
  let last = "";
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onUpdate: (markdown: string) => void = () => {};
  let writing = Promise.resolve();

  async function sync() {
    const run = writing.then(async () => {
      const listed = await project.listFileTree();
      // A directory symlink is only in `symlinks`. A link to a file is in both, and stays a file.
      const folders = listed.symlinks.filter((link) => !listed.files.includes(link));
      const markdown = await renderProjectMap(
        project.root,
        listed.files.filter((file) => !file.endsWith("/")),
        research,
        folders,
      );
      const file = path.join(project.root, MAP_FILE);
      const current = await readFile(file, "utf8").catch(() => "");
      if (current !== markdown) {
        await mkdir(path.dirname(file), { recursive: true });
        await writeFile(file, markdown);
      }
      if (markdown !== last) {
        last = markdown;
        onUpdate(markdown);
      }
      return markdown;
    });
    writing = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  // A visible file changed. Hidden records refresh through `sync` after a commit.
  project.onFilesChange(() => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => void sync().catch(() => {}), 80);
  });

  return {
    sync,
    onUpdate(listener: (markdown: string) => void) {
      onUpdate = listener;
    },
    close() {
      if (timer) clearTimeout(timer);
    },
  };
}

export type ProjectMap = ReturnType<typeof openMap>;

function activity(commit: QuestionCommit) {
  const bits = [commit.subject];
  if (commit.agent) bits.push(commit.agent);
  if (commit.status) bits.push(commit.status);
  return { date: commit.date, line: bits.join(" · ") };
}

function gist(relative: string, text: string) {
  if (text.includes("\0")) return "Binary file.";
  const markdown = relative.endsWith(".md");
  const body = markdown ? splitFrontmatter(text).body : text;
  let fence = false;
  let heading: string | undefined;
  for (const raw of body.split("\n")) {
    const line = raw.trim();
    if (line.startsWith("```")) {
      fence = !fence;
      continue;
    }
    if (fence || !line) continue;
    if (markdown && /^#{1,6}\s/.test(line)) {
      heading ??= clip(plain(line.replace(/^#{1,6}\s+/, "")), GIST_MAX);
      continue;
    }
    const sentence = plain(markdown ? line : line.replace(/^#\s*/, ""));
    if (sentence) return clip(sentence, GIST_MAX);
  }
  return heading ?? "Empty.";
}

/** A gist is prose. Inline math becomes words (`\\gamma` is gamma); display math is dropped. */
function plain(line: string) {
  const readable = line
    .replace(/\$\$[\s\S]*?\$\$/g, " ")
    .replace(/\$([^$]+)\$/g, (_match, math: string) => ` ${readMath(math)} `);
  return readable.replace(/[*_`]/g, "").replace(/\s+/g, " ").trim();
}

const MATH_WORD: Record<string, string> = {
  alpha: "alpha",
  beta: "beta",
  gamma: "gamma",
  delta: "delta",
  theta: "theta",
  pi: "pi",
  omega: "omega",
  cos: "cos",
  sin: "sin",
  tan: "tan",
  int: "integral",
  infty: "infinity",
  cdot: "",
  hat: "",
};

function readMath(math: string) {
  return math
    .replace(/\\([a-zA-Z]+)/g, (_match, name: string) => MATH_WORD[name] ?? name)
    .replace(/[{}]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function clip(text: string, max: number) {
  if (text.length <= max) return text;
  return `${text.slice(0, max - 1)}…`;
}
