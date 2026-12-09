# Research

Git is the research tree. A **question** is one branch. A **commit** is one step on that question: opening it, a task, a finding, or an agent turn. lilac writes the commit. The person using the app is never asked to.

A question here is the work log of a **question task** in the tasks (`core/src/tasks/`). The task holds the sentence, its place in the tree, and whether it is complete. The branch holds the tasks, findings, and turns. The task's `research` field names the question: the first work on the task `damping` makes the branch `q/damping`, and the branch keeps that name if the task's codeword changes later. An agent proposes a question, a person accepts it, and the branch is made when its first task is added. Completing the task does not change the question's `status` here.

Notes a person reads, such as `oscillator.md`, stay ordinary MyST files in the project folder. Question, task, and finding records are hidden. The UI reads them through `questions/list`, `questions/get`, and `questions/history`.

## Why the records are Markdown

A finding is a sentence someone will read in a diff. Markdown diffs line by line. A JSON object does not.

Agents already write Markdown, so the same habit writes a finding. The prose sits in the body. The header is a small YAML subset (strings and lists of strings) and carries only what git cannot: which question a task belongs to, which findings a task produced, related and derived questions, and status. The editor already treats a leading `---` block as metadata and leaves it untouched.

The files live under `.lilac/research/`. The project tree skips hidden folders, so these records never show up as notes. `.lilac/traces/`, `.lilac/outputs/`, and `.lilac/worktrees/` are working memory and are gitignored. The records are committed. They are the source of truth, together with the commits.

`examples/welcome/.lilac/research/` is one question, two tasks, and a finding, about the oscillator note.

## Records

```text
.lilac/research/questions/<id>.md
.lilac/research/tasks/<id>.md
.lilac/research/findings/<id>.md
```

A question is one or two sentences, at most 280 characters (a question an agent proposes is at most 200). It has many tasks. Each task has findings: what that task revealed about the question.

```markdown
---
id: how-does-gamma-shape-the-envelope
kind: question
status: open
branch: q/how-does-gamma-shape-the-envelope
tasks:
  - trace-the-envelope
  - hold-the-frequency
related: []
derived: []
---

How does damping shape the oscillator envelope?
```

| Field | Question | Task | Finding |
| --- | --- | --- | --- |
| `status` | `open`, `answered`, `abandoned` | `open`, `done` | `proposed`, `accepted` |
| links | `tasks`, `related`, `derived` | `question`, `findings` | `question`, `task` |

`related` and `derived` are question ids. A task becomes `done` when it gains a finding. The finding stays `proposed` until a later merge accepts it. `answered` is reserved for that merge.

Ids are lowercase words joined by hyphens. The branch recorded on the question is `q/<id>`.

`related` and `derived` are no longer written for a new question. A question's `derived` list is still read once: `importQuestions` (in `core/src/tasks/store.ts`) turns every question on a `q/<id>` branch into a question task when the core opens, puts each derived question below the one it came from, and makes an answered or abandoned one complete. It does so once per question, so deleting a task does not bring it back.

## Commits

Every lilac commit has the author `lilac <lilac@local>`, a subject of at most 72 characters, a blank line, and trailers. Trailers that do not apply are omitted. The order is fixed.

```text
Turn: Fit gamma.

Question: how-does-gamma-shape-the-envelope
Task: fit-gamma
Agent: echo
Session: 4f2a9c1e-7b0d-4e5a-9c3f-1a2b3c4d5e6f
Run: 9c0e1a22-3b4d-5e6f-7081-92a3b4c5d6e7
Status: done
```

| Subject | When |
| --- | --- |
| `Question: <summary>` | The question is opened |
| `Task: <summary>` | A task is added |
| `Finding: <summary>` | A finding is recorded |
| `Turn: <prompt>` | An agent turn ends |
| `Abandon: <summary>` | The question is abandoned |
| `Start the project` | The first commit, on a new repo |

| Trailer | Meaning |
| --- | --- |
| `Question` | Question id |
| `Task` | Task id |
| `Finding` | Finding id |
| `Agent` | Agent id (`echo`, `claude`, ...) |
| `Session` | ACP session id, reused across turns of that agent |
| `Run` | This turn, a new id each commit |
| `Status` | `open`, `done`, `proposed`, `abandoned`, `error`, or an ACP stop reason |

`git interpret-trailers --parse` reads the same keys. `questions/history` is `git log` of the question branch since it left the base branch (`main`, or `master`), newest first.

A turn that changes no files still commits, so the run is in the log. The commit lands on the checked-out question branch. Turns are committed one at a time, which is how several agents share one branch.

## Branches and worktrees

Working on a question checks out `q/<id>`. Agents share that checkout. Every branch switch goes through one helper in `tree.ts` that holds the **carried** files aside first. A carried file is a project-wide file that belongs to no question, such as the tasks file (`openResearch(root, { carried })`, and `main.ts` passes the path). The program rewrites it all the time and a turn commit records it on the branch, so a plain `git checkout` would stop with "local changes would be overwritten" or swap in the branch's older copy. The helper puts the file back to HEAD (or removes it when HEAD does not track it), switches, and writes the program's bytes back. The writer of those files may also pass `exclusive`, a function every switch runs through, so that it can keep its own writes out of the middle of one. This module does not know what the file is. A second worktree is rare, for a conflicting experiment: `addWorktree` forks `exp/<question>/<name>` into `.lilac/worktrees/<name>`, which is gitignored and does not appear in the project tree.

Abandoning a question sets its status to `abandoned`, tags `abandoned/<id>`, and leaves the branch in place. Branches are not deleted.

Large outputs go in `.lilac/outputs/<sha256>`. That directory is gitignored, so the bytes are not in the history. The hash is the address.

A project that is already a git repo uses that repo. A folder inside another repo (the sample project inside lilac) keeps its history in `.lilac/git`. A `.git` gitfile points at that directory so an agent started in the folder searches this project, not the outer repo's gitignore. The outer repo does not track the gitfile.

## API

| Method | Returns |
| --- | --- |
| `questions/list` | Every question on a `q/<id>` branch |
| `questions/get` | The question, its tasks, and each task's findings. `id` is the question id, or the codeword of its question task |
| `questions/history` | Commits on that question's branch |
| `questions/addTask` | Adds a task on that question's branch. `questionId` is the codeword of an open question task, and its branch is made on the first task |
| `questions/addFinding` | Records a finding, marks the task done, and commits |
| `graph/read` | Every question with its tasks and findings, and whether it reads as abandoned |

## Graph

`graph/read` feeds the research graph (right pane, opens in the middle). It reads every `q/<id>` branch with `git show`, the same way `questions/get` does. A question reads as **abandoned** when its record says so, or when it carries an `abandoned/<id>` tag and its branch is not merged into the base branch. Merging the branch makes it live again.

There is no SQLite index. A graph of tens of questions is a few dozen `git show` calls, and a second store would have to be kept in sync with git. Add one when the read gets slow, not before.

## Tools

Agents write questions, tasks, and findings through the `lilac` MCP server (`mcp.ts`), not by editing the Markdown files.

The server is a small stdio process. The core gives it to every agent on `session/new`. Each tool calls back into the core, and the core is the only process that runs git, so the branch, the links, and the trailers stay intact. ACP has no stable method for custom tools. A direct file write would skip the branch and the commit.

The tool descriptions, and a short note attached to the session, tell the agent to keep a question to one or two sentences and a finding to one sentence. `create_question` does not open a branch. It files a proposal for a question task (`tasks/propose`) with the codeword the agent suggests, and the tasks store refuses a near-copy of a task or of a waiting or dismissed proposal. A person accepts it, and only then can `add_task` start its work. A follow-up on the same work adds a finding to the existing task.

`questions/addTask` and `questions/addFinding` also push `questions/updated`, so the questions view reloads while the agent is still working.

`listQuestions`, `getQuestion`, and `history` read with `git show` and `git log`. They do not depend on which branch is checked out.

## Files

```text
research/
  README.md     this format
  records.ts    Markdown records and their links
  commit.ts     subject line and trailers
  git.ts        the git CLI: repo, branch, commit, worktree
  tree.ts       the query API, the turn commit, and the branch switch
  mcp.ts        stdio MCP server: the agent's read and write tools
```
