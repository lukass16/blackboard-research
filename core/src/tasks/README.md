# Tasks

A **task** is something a person wants from the project, written as one plain sentence. Its kind is **goal** (work to do) or **question** (something open, answered by research and a report). Each has a **codeword**, one or two words that name its subject, such as `Damping`. Either kind may name a **metric**: a few words on what to optimize. Tasks nest, and one project holds one forest. A person creates, edits, completes, and accepts. Agents read, report, and propose. Small steps and to-dos do not belong here.

```text
store.ts    the forest and its rules, saved to .lilac/tasks.json
code.ts     the codeword: its shape, and one made from a sentence
legacy.ts   older files, read once
refs.ts     find `$code` in text, and render task details for a prompt
render.ts   the open tree, one task, and the archive as plain text for agents
similar.ts  the near-copy check
brief.ts    the brief: its five parts, the check, and the part an agent may not change alone
report.ts   the research report: its sections, and the line that tells an agent how each kind works
check.ts    checkEvidence: the sources, quotes, links and numbers of a report, checked against what it cites
mcp.ts      list_tasks, list_graphs, report_progress, propose_task, write_brief, write_report, check_report, propose_done, served by the lilac MCP server
```

## File

`.lilac/tasks.json`, `{ "tasks": [...], "proposals": [...], "dismissed": [...], "imported": [...] }`, written only by the core (atomically). Git tracks it, so the history travels with the project. A missing or torn file is an empty forest.

```text
task:     code, kind, text, parent?, metric?, research?, graphs?[], researchReport?{at, agent?, text}, brief?{at, by?, text}, briefProposal?{at, by, text, why}, briefChanges?[{at, by?, why}], review?{check?, critic?}, agents[], createdAt, completedAt?, outcome?, reports[{at, agent?, text}]
proposal: id, by, at, then either  new (kind, code, text, parent?, metric?, brief?, graphs?)  or  done (code, outcome)
```

- **Text.** One line, 8 to 280 characters, no list marker, no backtick. A question ends with `?`, a goal does not.
- **Codeword.** The `code` field: one word, or two joined by a hyphen, in lowercase (`damping`, `gamma-fit`). People read it with capitals (`Damping`, `Gamma-Fit`, see `codeword` in `protocol.ts`), and `$Damping` and `$damping` are the same reference. It is unique in the forest, complete tasks included, so an old `$code` never means a new task. A person names it or leaves it out. Left out, it is made from the sentence: the first word that names something, skipping the verb a goal starts with (`Understand how damping shapes the motion` is `damping`), or that word joined with a later one when it is taken. `tasks/update` with `rename` changes it and moves the tasks below along. A `$code` written before a rename no longer finds the task.
- **Nesting.** Any kind under any kind, down to 6 levels. A parent must be open.
- **Status.** Only `completedAt` is stored. `active` means an agent on the task is running a turn right now (`agents/now`). Everything else open is `idle`. Status is computed where it is shown, never sent.
- **Reports.** One line of text, at most 300 characters. A report puts the agent on the task.

## Complete and archive

A person completes a task, with an optional one-sentence outcome. If tasks below it are open, the core refuses and names them. With `cascade` they complete too, and the ones already complete stay as they are. Complete tasks form the archive. `reopen` needs the parent to be open. `remove` only takes a task with nothing below it.

## Older files

`fromLegacy` reads two older shapes once, and the next save writes today's. The first Tasks list was an array of `{ code, status, activity, history }`: each entry becomes a goal that keeps its code, agents, and what it said it was doing (as reports), and the words of its code stand in for the sentence. Drafts of this feature saved `.lilac/intents.json` with `items` and a code made from the whole sentence: those are read when `tasks.json` is missing, and each such code becomes a codeword. A draft proposal gets a codeword too, and a draft question keeps its old code as `research`, since its branch was named after it.

## Proposals

Agents have no tool that creates or completes a task. `propose_task` and `propose_done` file a proposal, which waits for a person like a suggested tag. The UI shows it at the place it would land, with Accept and Dismiss.

- **New.** The agent suggests the codeword, and a waiting proposal holds it: no task or other proposal may take it. A person can change it once the task exists. The text follows the same rules as a person's, with a 200 character limit. Agents add tasks at most 3 levels deep, and a parent takes at most 5 open tasks below it, counting proposals waiting for it. Each agent may have 3 proposals waiting, and the project 8.
- **Near-copy.** The core refuses text close to a task (complete ones too), a waiting proposal, or a dismissed text. Dismissing a `new` proposal remembers its text, so it cannot be filed again.
- **Done.** Any agent may propose done on any open task. One waits per task. Accepting it completes the task with the cascade rule above, and a person may rewrite the outcome. Completing or deleting the task drops its waiting proposal.
- **Accept.** A `new` proposal becomes a task, and fails with a plain message if its parent was completed or deleted meanwhile.

A person puts agents on an open task with `assign`, and takes them off with `unassign`. `assign` refuses a name that is not a channel member. Reporting also puts an agent on the task. An agent learns of it on its next turn.

## Research mode

The kind decides how an agent works. A goal means do the work. A question means research: gather sources, design and run tests, and write a **research report** for a person to read. An agent's prompt says so in one line per kind it is on (`KIND_MODE`), `list_tasks` with a code repeats it, and the `lilac-tasks` skill has the steps.

- **Report.** `write_report` saves Markdown on the question as `researchReport`, and a later call replaces it. It has these `## ` sections in this order: `Answer`, `What we found`, `How we tested it`, `Sources` (others, such as `Open points`, may follow). None may be empty, and the whole is at most 20,000 characters. A goal has no report.
- **Evidence.** The report names its evidence the way a channel message does: a file path, a run name, `finding:<id>`, `source:<id>`. The Report window makes them links. `check_report` checks the papers, quotes, links and numbers (see Checking a report). The core does not check files and runs.
- **Done.** An agent's `propose_done` on a question is refused until the question has a report. A person can still complete it without one.
- **Reading it.** A question with a report shows a `Report` pill in the Tasks table, open or in the archive, which opens the Report window. For agents, `list_tasks` with the code shows the whole report, and the archive shows its answer.

## Brief

The sentence is the title. The **brief** says what it means: Markdown with five `## ` parts in this order, none empty, at most 4,000 characters: `Goal`, `Done looks like`, `Out of scope`, `Known so far`, `Watch for`. It is on any open task, goal or question. `write_brief` (the tool) and `tasks/writeBrief` take the whole text and one line on why.

- **A person.** Their brief is saved at once, and clears what waited. The log line says `Edited`, or `First brief`.
- **An agent's first brief** waits as `briefProposal`, with Accept, Edit and Dismiss for a person. So does a brief sent with `propose_task`: one Accept makes the task with it.
- **An agent's later change.** Known so far and Watch for are saved at once, with its line on why. A change to Goal, Done looks like or Out of scope waits as `briefProposal`, and work goes on with the accepted text. Accepting takes the waiting Goal, Done looks like and Out of scope, and keeps the rest as agents changed it meanwhile. A person may accept with their own text (`tasks/acceptBrief` with `text`).
- **Reading it.** A task with a brief has a quiet `Brief` pill in the Tasks table, and `Brief?` while a change waits. Both open the Brief window: the five parts in the reading font, the parts a waiting change touches marked, Accept, Edit and Dismiss, and the change log under it. The open row always has a Brief button, so a person can write the first one. A suggested task shows its brief folded under it.
- **Log.** `briefChanges` has one line per saved change, newest last, the last 50.
- **Prompt.** The accepted brief is part of the text under `You are on these tasks:` and of the details a `$code` brings, so a change reaches every agent on the task on its next turn. A waiting proposal is not shown there. Completing a task drops its waiting brief.
- **Interview.** A habit written in `core/rules/SKILL.md` and the `lilac-tasks` skill, not code: the lead asks around 5 short questions in one message, each with a suggested answer, then sends the brief.

## Checking a report

`check_report` (`tasks/checkReport`, `checkEvidence` in `check.ts`) reads the report and returns one line per item, each `ok`, `warn` or `fail`. A line that quotes a paper in double quotes and names it with `source:<key>` is a **claim**. The key is a paper's citation key (see `core/src/literature/`).

| Check | Hard | What it asks |
| --- | --- | --- |
| source | yes | Every `source:<key>` is a paper in a graph the caller may use. |
| quote | yes | Every quote is found in the text of a paper named on its own line: the row's abstract and its converted artefact, never the overview an agent wrote. Case, spaces, curly quotes, dashes and line-break hyphens are folded, and `…` or `...` splits a quote into pieces that are each found. A quote with no source on its line only warns. |
| link | no | Each address opens, through the core's `http` and so the sandbox's network rules. |
| number | no | Each number in a claim, outside its quote, also appears in its quote. |

A `fail` means the report cannot be trusted. The result is not stored: it is worked out again when asked, so it follows the papers as they are now. Fenced code claims nothing.

The checker's and the critic's **verdicts** are stored: `review.check` and `review.critic`, each `{at, by, model?, verdict: approve | revise, text}`, saved with `tasks/writeReview`. Writing the report again drops both, because a verdict is on the report it read. In a literature sweep (see `core/src/channel/`) the verdicts are saved here by the channel, and the checker's `approve` is refused while a source or a quote fails.

## Graphs on a task

A task may be handed **graphs** (`graphs`, graph refs as in a profile). A person sets them with `tasks/update` or `tasks/create`, and an agent names them in `propose_task`, where a person's Accept hands them over. Each must exist. `list_graphs` shows an agent every graph's name, rows and `about` line, so it can pick.

- **Reach.** While a task is open, every agent on it reaches its graphs, besides its profile's graphs and the `library` (`graphsOnTasks` and `graphsFor`). An agent that leaves the task, or a task that completes, takes the graphs out of reach. The lead follows the same rule: handing a graph to a task or an agent only names it, and the lead may not use one it was not given.
- **Prompt.** The tasks block lists each handed graph under `Graphs handed to your tasks.`, with its row count and `about` line, so a change reaches the agent on its next turn.

## Research questions

A question task can have a work log: a research branch (see `core/src/research/README.md`). The task's `research` field is the id of its research question, and the branch is `q/<research>`. The first work on a question names the branch after its codeword. A rename of the codeword leaves `research` alone, so the work log stays, and that name stays taken as a codeword.

- **Import.** When the core opens, `importQuestions` makes a question task for every research question that has none, once each. `research` is the question id, and the text is the summary as written, without the text rules. The codeword is the id when that is one and is free, or else is made from the summary. An answered or abandoned question arrives complete, with the outcome `Answered` or `Abandoned`. A question's `derived` list puts those questions below it, unless one already has a parent or the link would loop. `imported` lists the ids done, so deleting a task does not bring it back. A second call changes nothing.
- **New questions.** `create_question` files a proposal (`kind: "question"`). A person accepts it, and the first `questions/addTask` on its codeword sets `research` and makes the branch. A task for a codeword that is not an open question task is refused.
- **Work log.** With Experimental on, the open row of a question that has a branch shows a `Work log` button that opens the question's window.
- **Complete.** Completing the task does not write the research record's status.
- **Git.** Because the file is tracked and the core rewrites it while a question branch is checked out, research switches branches with the file carried along. `main.ts` passes `TASKS_FILE` to `openResearch`, and the research layer does not know what it is. Saves run one at a time, and each switch runs through `Tasks.exclusive`, so a save asked for during a switch waits and lands after it.

## In the prompt

`$code` in a message works like `@name`: the composer completes it, and every agent that reads the message gets that task's details ahead of the message (`taskContext` in `ChannelDeps`). The engine only collects the codes. `main.ts` renders them.

Each agent also gets the open tasks it is on (`ownTasks`), under `You are on these tasks:`. It is sent on the agent's first turn and again whenever the text changes, the same way an edited summary is. The agent is shown as active on them, so the text only changes when the tasks or their reports do.

## Cost

`cost.ts` counts what each Task and the project use, in `.lilac/cost.json`: tokens (estimated from prompt and reply, the same on every harness), time, turns, and money. Money is the growth of the OpenRouter key's spend (`models/spend.ts`) across a turn, so a plan login has tokens and time and no money. A Task has the default limit (50M tokens, $100 on a key, 30 days, constants `DEFAULT_LIMIT`) unless a person sets its own with `tasks/update` `limit` (`null` clears it). No agent tool sets a limit. At the limit a workflow thread on the Task pauses (see the channel README) and Continue allows the same amount again. `cost/read` returns the totals, each Task's limit and the defaults.

## Skill

`core/skills/lilac-tasks/SKILL.md` is copied into a project like the other first-party skills. It says when to report, when to propose, and what the limits are.

## RPC

| Method | Does |
| --- | --- |
| `tasks/list` | the whole state, complete tasks included |
| `tasks/create`, `tasks/update` | write a task, or edit its text, metric, codeword, cost `limit`, or `graphs` (each must exist, and `update` replaces the list) |
| `cost/read` | what each task and the project have used, and the limits |
| `tasks/complete`, `tasks/reopen`, `tasks/remove` | close, reopen, delete |
| `tasks/report` | add a report (`agent` links the caller) |
| `tasks/writeReport` | save the research report of an open question (`agent` links the caller) |
| `tasks/writeBrief` | save the brief of an open task, or an agent's waiting one (`agent` marks the caller) |
| `tasks/acceptBrief`, `tasks/dismissBrief` | a person accepts the waiting brief (with an optional edited `text`), or dismisses it |
| `tasks/checkReport` | the checks of a question's report, as `EvidenceLine`s (`agent` limits the papers to its graphs) |
| `tasks/writeReview` | save the checker's or the critic's verdict on the report |
| `tasks/propose` | an agent files a `new` or `done` proposal (`by` names it), result `{ id, note }` |
| `tasks/accept`, `tasks/dismiss` | a person accepts a proposal (result: the new or completed task), or dismisses it |
| `tasks/assign`, `tasks/unassign` | put an agent on an open task, or take it off |
| `tasks/read` | the open tree, one task, or the archive, as text |

The core pushes `tasks/updated` with the whole state after each change.
