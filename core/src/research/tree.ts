import { createHash, randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Finding, Question, QuestionCommit, QuestionDetail, ResearchGraph, Task } from "../protocol.js";
import { commitSubject, formatCommit, parseTrailers } from "./commit.js";
import {
  annotatedTag,
  baseBranch,
  branches,
  checkout,
  commitAll,
  createBranch,
  currentBranch,
  ensureGitignore,
  ensureRootCommit,
  addWorktree as gitAddWorktree,
  isMerged,
  MACHINE_FILES,
  openRepo,
  type Repo,
  readBlob,
  readLog,
  runGit,
  tagExists,
  untrackMachineFiles,
} from "./git.js";
import {
  assertId,
  experimentBranch,
  findingPath,
  QUESTION_MAX,
  questionBranch,
  questionPath,
  readFinding,
  readQuestion,
  readTask,
  slug,
  taskPath,
  writeFinding,
  writeQuestion,
  writeTask,
} from "./records.js";

/**
 * The research tree. A question is a branch named `q/<id>`. Several agents share that
 * branch. A commit is a question, a task, a finding, or an agent turn. Querying reads
 * the branch with `git show`, so the answer does not depend on which branch is checked out.
 */

const TASK_MAX = 2000;

export type TurnCommit = {
  agent: string;
  sessionId: string;
  prompt: string;
  stopReason?: string;
  error?: string;
  /** Set to pin the task. Otherwise the latest `Task` trailer on the branch is kept. */
  task?: string;
};

export type ResearchOptions = {
  /**
   * Project-wide files that belong to no question, as paths from the project root. The program rewrites
   * them while a question branch is checked out, so a branch switch holds them aside and puts them back.
   */
  carried?: string[];
  /**
   * Whoever writes the carried files runs every branch switch through this, so that none of its writes
   * lands in the middle of one and is lost. Left out, a switch just runs.
   */
  exclusive?: <T>(switchBranch: () => Promise<T>) => Promise<T>;
};

export async function openResearch(dir: string, options: ResearchOptions = {}): Promise<Research> {
  const repo = await openRepo(dir);
  await ensureGitignore(repo);
  // Notes land on the base branch. Question files are committed on their own branches.
  const fresh = await ensureRootCommit(repo, formatCommit({ subject: "Start the project", status: "open" }));
  if (fresh) await importDiskQuestions(repo, options);
  else
    await untrackMachineFiles(
      repo,
      formatCommit({ subject: "Stop tracking chat and per-machine files", status: "open" }),
    );
  return new Research(repo, options);
}

export class Research {
  private tail: Promise<void> = Promise.resolve();

  constructor(
    private readonly repo: Repo,
    private readonly options: ResearchOptions,
  ) {}

  listQuestions(): Promise<Question[]> {
    return this.enqueue(() => this.listQuestionsNow());
  }

  getQuestion(id: string): Promise<QuestionDetail> {
    return this.enqueue(() => this.getQuestionNow(id));
  }

  /**
   * Every question with its tasks and findings, for the graph. Rebuilt from git on each call:
   * `git show` per record is cheap at this size, so there is no separate index to keep in sync.
   */
  readGraph(): Promise<ResearchGraph> {
    return this.enqueue(async () => {
      const questions: ResearchGraph["questions"] = [];
      for (const { id } of await this.listQuestionsNow()) {
        const detail = await this.getQuestionNow(id);
        questions.push({ ...detail, abandoned: detail.question.status === "abandoned" });
      }
      return { questions };
    });
  }

  /** Commits on the question branch that are not on the base branch, newest first. */
  history(id: string): Promise<QuestionCommit[]> {
    return this.enqueue(async () => {
      assertId(id);
      const branch = questionBranch(id);
      if (!(await branches(this.repo)).includes(branch)) throw new Error(`Unknown question: ${id}`);
      const base = await baseBranch(this.repo);
      const commits = await readLog(this.repo, `${base}..${branch}`);
      return commits.map(toQuestionCommit);
    });
  }

  /**
   * The branch for a question, made on first use. The id is the task's code, so the task and `q/<id>` share a name.
   * A second call returns the question that is there.
   */
  ensureQuestion(id: string, summary: string): Promise<Question> {
    return this.enqueue(async () => {
      const text = prose(summary, "A question needs a summary", QUESTION_MAX);
      assertId(id);
      const branch = questionBranch(id);
      const existing = (await branches(this.repo)).includes(branch)
        ? await this.readQuestionNow(id)
        : undefined;
      if (existing) return existing;
      const base = await baseBranch(this.repo);
      await switchBranch(this.repo, this.options, branch, base);
      const question: Question = {
        id,
        summary: text,
        status: "open",
        branch,
        tasks: [],
        related: [],
        derived: [],
      };
      await writeRecord(this.repo.root, questionPath(id), writeQuestion(question));
      await commitAll(
        this.repo,
        formatCommit({ subject: commitSubject("Question: ", text), question: id, status: "open" }),
      );
      return question;
    });
  }

  addTask(questionId: string, summary: string, options?: { id?: string }): Promise<Task> {
    return this.enqueue(async () => {
      const text = prose(summary, "A task needs a summary", TASK_MAX);
      const id = options?.id ?? slug(text);
      assertId(id);
      assertId(questionId);
      await switchBranch(this.repo, this.options, questionBranch(questionId));
      const question = readQuestion(await readWorkFile(this.repo.root, questionPath(questionId)));
      if (question.tasks.includes(id)) throw new Error(`Task already exists: ${id}`);
      const task: Task = { id, question: questionId, summary: text, status: "open", findings: [] };
      question.tasks = [...question.tasks, id];
      await writeRecord(this.repo.root, questionPath(questionId), writeQuestion(question));
      await writeRecord(this.repo.root, taskPath(id), writeTask(task));
      await commitAll(
        this.repo,
        formatCommit({
          subject: commitSubject("Task: ", text),
          question: questionId,
          task: id,
          status: "open",
        }),
      );
      return task;
    });
  }

  addFinding(taskId: string, summary: string, options?: { id?: string }): Promise<Finding> {
    return this.enqueue(async () => {
      const text = prose(summary, "A finding needs a summary", TASK_MAX);
      const id = options?.id ?? slug(text);
      assertId(id);
      assertId(taskId);
      const located = await this.findTask(taskId);
      await switchBranch(this.repo, this.options, questionBranch(located.question));
      const task = readTask(await readWorkFile(this.repo.root, taskPath(taskId)));
      if (task.findings.includes(id)) throw new Error(`Finding already exists: ${id}`);
      const finding: Finding = {
        id,
        question: task.question,
        task: taskId,
        summary: text,
        status: "proposed",
      };
      // The task has revealed something, so it is done. The finding itself stays proposed.
      task.status = "done";
      task.findings = [...task.findings, id];
      await writeRecord(this.repo.root, taskPath(taskId), writeTask(task));
      await writeRecord(this.repo.root, findingPath(id), writeFinding(finding));
      await commitAll(
        this.repo,
        formatCommit({
          subject: commitSubject("Finding: ", text),
          question: task.question,
          task: taskId,
          finding: id,
          status: "proposed",
        }),
      );
      return finding;
    });
  }

  /**
   * Keep the branch and point `abandoned/<id>` at it. An abandoned question is tagged, not deleted.
   * Merging the branch (an accepted finding) is the research graph's job.
   */
  abandonQuestion(id: string): Promise<void> {
    return this.enqueue(async () => {
      assertId(id);
      await switchBranch(this.repo, this.options, questionBranch(id));
      const question = readQuestion(await readWorkFile(this.repo.root, questionPath(id)));
      question.status = "abandoned";
      await writeRecord(this.repo.root, questionPath(id), writeQuestion(question));
      await commitAll(
        this.repo,
        formatCommit({
          subject: commitSubject("Abandon: ", question.summary),
          question: id,
          status: "abandoned",
        }),
      );
      const name = `abandoned/${id}`;
      if (!(await tagExists(this.repo, name))) {
        await annotatedTag(this.repo, name, `Abandoned question: ${question.summary}`);
      }
    });
  }

  /**
   * Rare: a conflicting experiment needs its own checkout. The folder is `.lilac/worktrees/<name>`,
   * gitignored, and the fork branch is `exp/<question>/<name>`, not a second question.
   */
  addWorktree(questionId: string, name: string): Promise<string> {
    return this.enqueue(async () => {
      assertId(questionId);
      assertId(name);
      const dest = path.join(this.repo.root, ".lilac", "worktrees", name);
      await gitAddWorktree(this.repo, dest, experimentBranch(questionId, name), questionBranch(questionId));
      return dest;
    });
  }

  /** Hash-addressed bytes in `.lilac/outputs/`. That directory is gitignored, so the blob is not history. */
  async storeOutput(bytes: Uint8Array): Promise<string> {
    const hash = createHash("sha256").update(bytes).digest("hex");
    const dir = path.join(this.repo.root, ".lilac", "outputs");
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, hash), bytes);
    return hash;
  }

  /**
   * After an agent turn, when the work tree is on a question branch. Several agents share the branch;
   * turns are committed one at a time. A turn that changes nothing still commits, so the run is in the log.
   * Returns the question id when a commit landed.
   */
  commitTurn(turn: TurnCommit): Promise<string | undefined> {
    return this.enqueue(async () => {
      const branch = await currentBranch(this.repo);
      if (!branch.startsWith("q/")) return undefined;
      const id = branch.slice(2);
      try {
        assertId(id);
      } catch {
        return undefined;
      }
      const base = await baseBranch(this.repo);
      const recent = await readLog(this.repo, `${base}..${branch}`);
      const task = turn.task ?? recent.map((commit) => parseTrailers(commit.body).Task).find(Boolean);
      const status = turn.error
        ? "error"
        : !turn.stopReason || turn.stopReason === "end_turn"
          ? "done"
          : turn.stopReason;
      const hash = await commitAll(
        this.repo,
        formatCommit({
          subject: commitSubject("Turn: ", turn.prompt),
          question: id,
          task,
          agent: turn.agent,
          session: turn.sessionId,
          run: randomUUID(),
          status,
        }),
        { allowEmpty: true },
      );
      return hash ? id : undefined;
    });
  }

  private async listQuestionsNow(): Promise<Question[]> {
    const questions: Question[] = [];
    for (const branch of await branches(this.repo)) {
      if (!branch.startsWith("q/")) continue;
      const id = branch.slice(2);
      try {
        assertId(id);
      } catch {
        continue;
      }
      const question = await this.readQuestionNow(id);
      if (question) questions.push(question);
    }
    questions.sort((a, b) => a.id.localeCompare(b.id));
    return questions;
  }

  /**
   * A question record from its branch. One rule for every reader: the question is abandoned when its
   * record says so, or when `abandoned/<id>` tags it and the branch was never merged into the base.
   */
  private async readQuestionNow(id: string): Promise<Question | undefined> {
    const branch = questionBranch(id);
    const text = await readBlob(this.repo, branch, questionPath(id));
    if (!text) return undefined;
    const question = readQuestion(text);
    if (question.status !== "abandoned" && (await tagExists(this.repo, `abandoned/${id}`))) {
      if (!(await isMerged(this.repo, branch, await baseBranch(this.repo)))) question.status = "abandoned";
    }
    return question;
  }

  private async getQuestionNow(id: string): Promise<QuestionDetail> {
    assertId(id);
    const branch = questionBranch(id);
    const question = await this.readQuestionNow(id);
    if (!question) throw new Error(`Unknown question: ${id}`);
    const tasks: QuestionDetail["tasks"] = [];
    for (const taskId of question.tasks) {
      const taskText = await readBlob(this.repo, branch, taskPath(taskId));
      if (!taskText) throw new Error(`Missing task ${taskId} on ${branch}`);
      const task = readTask(taskText);
      const findings: Finding[] = [];
      for (const findingId of task.findings) {
        const findingText = await readBlob(this.repo, branch, findingPath(findingId));
        if (!findingText) throw new Error(`Missing finding ${findingId} on ${branch}`);
        findings.push(readFinding(findingText));
      }
      tasks.push({ task, findings });
    }
    return { question, tasks };
  }

  private async findTask(taskId: string): Promise<Task> {
    for (const branch of await branches(this.repo)) {
      const text = await readBlob(this.repo, branch, taskPath(taskId));
      if (text) return readTask(text);
    }
    throw new Error(`Unknown task: ${taskId}`);
  }

  private enqueue<T>(job: () => Promise<T>): Promise<T> {
    const run = this.tail.then(job);
    this.tail = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }
}

/** Seed records already on disk become a question branch. Used once, when the repo is new. */
async function importDiskQuestions(repo: Repo, options: ResearchOptions) {
  const dir = path.join(repo.root, ".lilac", "research", "questions");
  let names: string[] = [];
  try {
    names = (await readdir(dir)).filter((name) => name.endsWith(".md")).sort();
  } catch {
    return;
  }
  if (!names.length) return;
  const base = await baseBranch(repo);
  for (const name of names) {
    const id = name.slice(0, -".md".length);
    assertId(id);
    await switchBranch(repo, options, base);
    if (!(await branches(repo)).includes(questionBranch(id)))
      await switchBranch(repo, options, questionBranch(id), base);
    else await switchBranch(repo, options, questionBranch(id));
    const question = readQuestion(await readWorkFile(repo.root, questionPath(id)));
    const paths = [questionPath(id)];
    for (const taskId of question.tasks) {
      paths.push(taskPath(taskId));
      const task = readTask(await readWorkFile(repo.root, taskPath(taskId)));
      for (const findingId of task.findings) paths.push(findingPath(findingId));
    }
    await commitAll(
      repo,
      formatCommit({
        subject: commitSubject("Question: ", question.summary),
        question: id,
        status: question.status,
      }),
      { paths },
    );
  }
  // One question: stay on it, so the next turn commits there. Several: leave the base checked out.
  if (names.length !== 1) await switchBranch(repo, options, base);
}

/**
 * Every branch switch goes through here. A carried file is tracked on some branches, changed in the work tree
 * by the program, and unwanted by git on a switch ("local changes would be overwritten"), or silently swapped for
 * the branch's older copy. So each is put back to HEAD (or removed when HEAD does not track it), the branch
 * changes, and the bytes the program wrote return. With `start`, the branch is created from it.
 */
async function switchBranch(repo: Repo, options: ResearchOptions, branch: string, start?: string) {
  if (!start && (await currentBranch(repo)) === branch) return;
  const hold = async () => {
    const held: { file: string; bytes: Buffer }[] = [];
    for (const file of [...MACHINE_FILES, ...(options.carried ?? [])]) {
      const bytes = await readFile(path.join(repo.root, file)).catch(() => undefined);
      if (bytes === undefined) continue;
      held.push({ file, bytes });
      if ((await readBlob(repo, "HEAD", file)) === undefined) await rm(path.join(repo.root, file));
      else await runGit(repo, ["checkout", "--quiet", "HEAD", "--", file]);
    }
    try {
      if (start) await createBranch(repo, branch, start);
      else await checkout(repo, branch);
    } finally {
      for (const { file, bytes } of held) {
        await mkdir(path.dirname(path.join(repo.root, file)), { recursive: true });
        await writeFile(path.join(repo.root, file), bytes);
      }
    }
  };
  // The writer of the carried files waits out the switch, so the bytes put back are its latest.
  await (options.exclusive ? options.exclusive(hold) : hold());
}

function toQuestionCommit(commit: {
  hash: string;
  subject: string;
  date: string;
  body: string;
}): QuestionCommit {
  const trailers = parseTrailers(commit.body);
  return {
    hash: commit.hash,
    subject: commit.subject,
    date: commit.date,
    question: trailers.Question,
    task: trailers.Task,
    finding: trailers.Finding,
    agent: trailers.Agent,
    session: trailers.Session,
    run: trailers.Run,
    status: trailers.Status,
  };
}

function prose(text: string, empty: string, max: number) {
  const summary = text.trim();
  if (!summary) throw new Error(empty);
  if (summary.length > max) throw new Error(`Keep it to ${max} characters`);
  return summary;
}

async function writeRecord(root: string, relative: string, markdown: string) {
  const file = path.join(root, relative);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, markdown);
}

async function readWorkFile(root: string, relative: string) {
  try {
    return await readFile(path.join(root, relative), "utf8");
  } catch {
    throw new Error(`Missing record: ${relative}`);
  }
}
