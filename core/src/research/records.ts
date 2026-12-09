import { splitFrontmatter } from "../frontmatter.js";
import type { Finding, FindingStatus, Question, QuestionStatus, Task, TaskStatus } from "../protocol.js";

/**
 * Question, task, and finding records. Hidden Markdown under `.lilac/research/`:
 * the project tree lists notes, and these files are read through the questions API.
 * The body is the prose. Frontmatter is only ids, status, and links.
 */

export const RESEARCH = ".lilac/research";

const ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** A question is a tweet: one or two sentences, 280 characters at most. */
export const QUESTION_MAX = 280;

const QUESTION_STATUS = new Set<QuestionStatus>(["open", "answered", "abandoned"]);
const TASK_STATUS = new Set<TaskStatus>(["open", "done"]);
const FINDING_STATUS = new Set<FindingStatus>(["proposed", "accepted"]);

export function assertId(id: string) {
  if (!ID.test(id)) throw new Error(`Bad id: ${id}`);
}

/** Stable id from a summary: lowercase words, hyphens, no punctuation. */
export function slug(text: string): string {
  const value = text
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/g, "");
  if (!ID.test(value)) throw new Error("Need a few words to name this");
  return value;
}

export function questionBranch(id: string) {
  assertId(id);
  return `q/${id}`;
}

/** A conflicting experiment forks the question. It is not itself a question branch. */
export function experimentBranch(questionId: string, name: string) {
  assertId(questionId);
  assertId(name);
  return `exp/${questionId}/${name}`;
}

export function questionPath(id: string) {
  assertId(id);
  return `${RESEARCH}/questions/${id}.md`;
}

export function taskPath(id: string) {
  assertId(id);
  return `${RESEARCH}/tasks/${id}.md`;
}

export function findingPath(id: string) {
  assertId(id);
  return `${RESEARCH}/findings/${id}.md`;
}

export function writeQuestion(question: Question): string {
  return serialize(
    [
      ["id", question.id],
      ["kind", "question"],
      ["status", question.status],
      ["branch", question.branch],
      ["tasks", question.tasks],
      ["related", question.related],
      ["derived", question.derived],
    ],
    question.summary,
  );
}

export function writeTask(task: Task): string {
  return serialize(
    [
      ["id", task.id],
      ["kind", "task"],
      ["question", task.question],
      ["status", task.status],
      ["findings", task.findings],
    ],
    task.summary,
  );
}

export function writeFinding(finding: Finding): string {
  return serialize(
    [
      ["id", finding.id],
      ["kind", "finding"],
      ["question", finding.question],
      ["task", finding.task],
      ["status", finding.status],
    ],
    finding.summary,
  );
}

export function readQuestion(markdown: string): Question {
  const fields = parseFields(markdown);
  if (fields.kind !== "question") throw new Error("Not a question record");
  const id = requireString(fields, "id");
  assertId(id);
  const status = requireString(fields, "status");
  if (!QUESTION_STATUS.has(status as QuestionStatus)) throw new Error(`Bad question status: ${status}`);
  const branch = requireString(fields, "branch");
  if (branch !== questionBranch(id)) throw new Error(`Question ${id} is not on branch ${branch}`);
  return {
    id,
    summary: fields.body,
    status: status as QuestionStatus,
    branch,
    tasks: requireList(fields, "tasks"),
    related: requireList(fields, "related"),
    derived: requireList(fields, "derived"),
  };
}

export function readTask(markdown: string): Task {
  const fields = parseFields(markdown);
  if (fields.kind !== "task") throw new Error("Not a task record");
  const id = requireString(fields, "id");
  assertId(id);
  const question = requireString(fields, "question");
  assertId(question);
  const status = requireString(fields, "status");
  if (!TASK_STATUS.has(status as TaskStatus)) throw new Error(`Bad task status: ${status}`);
  return {
    id,
    question,
    summary: fields.body,
    status: status as TaskStatus,
    findings: requireList(fields, "findings"),
  };
}

export function readFinding(markdown: string): Finding {
  const fields = parseFields(markdown);
  if (fields.kind !== "finding") throw new Error("Not a finding record");
  const id = requireString(fields, "id");
  assertId(id);
  const question = requireString(fields, "question");
  assertId(question);
  const task = requireString(fields, "task");
  assertId(task);
  const status = requireString(fields, "status");
  if (!FINDING_STATUS.has(status as FindingStatus)) throw new Error(`Bad finding status: ${status}`);
  return { id, question, task, summary: fields.body, status: status as FindingStatus };
}

type Fields = Record<string, string | string[]> & { body: string };

/** A small YAML subset: string scalars and lists of strings. Prose stays in the body. */
export function serialize(fields: Array<[string, string | string[]]>, body: string): string {
  const lines = ["---"];
  for (const [key, value] of fields) {
    if (typeof value === "string") {
      lines.push(`${key}: ${value}`);
      continue;
    }
    if (value.length === 0) {
      lines.push(`${key}: []`);
      continue;
    }
    lines.push(`${key}:`);
    for (const item of value) lines.push(`  - ${item}`);
  }
  lines.push("---", "", body.trim(), "");
  return `${lines.join("\n")}`;
}

export function parseFields(markdown: string): Fields {
  const { frontmatter, body } = splitFrontmatter(markdown);
  if (!frontmatter) throw new Error("Record is missing frontmatter");
  const yaml = frontmatter.replace(/^---\n/, "").replace(/\n---\n?$/, "");
  const fields: Record<string, string | string[]> = {};
  const lines = yaml.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? "";
    if (!line.trim()) continue;
    const match = /^([a-z]+):\s*(.*)$/.exec(line);
    if (!match) throw new Error(`Bad record line: ${line}`);
    const key = match[1] ?? "";
    const rest = (match[2] ?? "").trim();
    if (rest === "[]") {
      fields[key] = [];
      continue;
    }
    if (rest === "") {
      const items: string[] = [];
      while ((lines[i + 1] ?? "").startsWith("  - ")) {
        i++;
        items.push((lines[i] ?? "").slice(4).trim());
      }
      fields[key] = items;
      continue;
    }
    fields[key] = rest;
  }
  const summary = body.trim();
  if (!summary) throw new Error("Record is missing its text");
  return { ...fields, body: summary };
}

function requireString(fields: Fields, key: string) {
  const value = fields[key];
  if (typeof value !== "string" || !value) throw new Error(`Record is missing ${key}`);
  return value;
}

function requireList(fields: Fields, key: string) {
  const value = fields[key];
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new Error(`Record field ${key} should be a list`);
  for (const item of value) assertId(item);
  return value;
}
