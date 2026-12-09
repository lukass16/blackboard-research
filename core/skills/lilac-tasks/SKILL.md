---
name: lilac-tasks
description: How to work with a lilac project's tasks. Use when you are on a goal or question, when the project's direction matters to your work, and before calling list_tasks, report_progress, write_brief, write_report, check_report, list_graphs, propose_task, or propose_done.
license: Apache-2.0
metadata:
  author: lilac
---

# Tasks

A lilac project keeps its direction as **tasks**. A **goal** is something to do. A **question** is
something to find out. The kind decides how you work: on a goal you do the work, and on a question
you research and write a report. Each task has a **codeword**: one word, or two joined by a
hyphen, that names its subject, such as `Damping` or `Gamma-Fit`. Tasks nest, and any kind may sit
under any kind. A person
writes them, puts agents on them, and completes them. You read them, report on them, and propose
changes. You never create or complete a task yourself.

A task is high level. A step, a to-do, or an implementation detail is not a task. Keep those in
your own plan, or as research tasks on a question.

## When you are on a task

Your prompt lists the tasks you are on. A message may also name one by its codeword, as `$Damping`.
Write it the same way when you mention a task. Capitals do not matter.

First, `list_tasks` with the codeword as `code` reads the task in full: the chain above it, its
mode, the metric, the tasks below, and every report so far. Several agents may share a task, so read
the reports before you start and do not repeat a try. If the task has a metric, that is what you
optimize. It is a few words of guidance, not a number you must report.

## The brief

A task may have a **brief**: what it means, in five parts, kept short. Your prompt shows the accepted
brief of each task you are on, and it is the truth about what is wanted. Read it before you work.

```markdown
## Goal
What is wanted, in a sentence or two.

## Done looks like
How a person will know it is done.

## Out of scope
What to leave alone.

## Known so far
What is already settled.

## Watch for
What to avoid or check, such as a correction the person made before.
```

- `write_brief` takes the whole brief and one line on why. Add what you learn to Known so far and
  Watch for, and keep the other parts as they are. Those two are saved at once.
- Your first brief, and any change to Goal, Done looks like or Out of scope, waits for a person to
  accept it. Keep working with the accepted text until then.
- When the lead interviews a person to write a brief, it asks around 5 short questions in one
  message, each with a suggested answer, so "ok" is a full reply.

## A goal: do the work

1. Work in a loop. Try one change, check it against the metric, keep it or undo it.
2. After each meaningful try, call `report_progress`: one sentence on what you tried, what it
   showed, and what you try next. Text only. A report puts you on the task.
3. When you think the goal is reached, call `propose_done` with the outcome in one sentence. Then
   keep working or reporting. A person decides.

## A question: research

A question is not answered by building something. You find out, and your output is a research
report that a person reads. The work log tools take the question's codeword (see the lilac-research
skill).

1. Gather sources. Search for papers with `search_papers` and keep the useful ones with
   `add_source`. Read the data and the code the project already has.
2. Design the tests. Decide what would show the answer one way or the other: an experiment, a
   comparison, a check against a known result. Write each one down with `add_task` before you run
   it.
3. Run them. Use `start_run` for anything long. Record what each test showed with `add_finding`,
   in one sentence, and say only what it showed.
4. After each step, call `report_progress` with one sentence.
5. Write the report with `write_report`. Then call `propose_done`. It is refused until the question
   has a report.

## The research report

The report is for a person who did not follow the work. Use plain words and short sentences. Explain
any term you cannot avoid. Put what you found first and how you found it after. Do not pad it.

It is Markdown with these sections, in this order:

```markdown
## Answer
Two or three plain sentences that answer the question. Say how sure you are.

## What we found
- One finding per line, with the evidence it rests on.

## How we tested it
Each test or experiment, what it compared, and what it showed.

## Sources
The papers, data, and files you used.

## Open points
Optional. What is still unknown, and what would settle it.
```

Link the evidence so a person can open it from the report: a file path such as `fit.py`, the name
of a run, `finding:<id>` for a finding in the work log, and `source:<id>` for a paper. Writing the
report again replaces it, so fix it when you learn more.

Put a quote in double quotes on the same line as the `source:<key>` it comes from, and copy it
exactly. Before you finish, run `check_report` with the task's code. It checks that every
`source:<key>` is a paper the project has and that every quote is in its paper (a `fail`, fix it),
and warns about a link that does not open or a number that is not in its quote. Fix every `fail`
and look at each `warn`.

## Proposing a task

`propose_task` is for a new goal or question that your work revealed and that deserves a person's
attention.

- Give it a codeword in `code`: the one word that names its subject, or two joined by a hyphen.
  "Understand how damping shapes the motion" is `Damping`. It must not be taken by a task or by a
  proposal that is waiting. A person may change it.
- One plain sentence, at most 200 characters, with no list and no code. A question ends with `?`. A
  goal does not.
- Name `graphs` (from `list_graphs`) when the task should work in some. A person's Accept hands them to everyone on the task.
- Name its `parent` when it belongs under a task. Leave it out for a top-level task.
- Read `list_tasks` first. A near-copy of a task, of a proposal that is waiting, or of one a
  person dismissed is refused. Do not file a dismissed one again.
- Agents add tasks at most 3 levels deep, and a parent takes at most 5 open tasks below it. You may
  have 3 proposals waiting, and the project 8. Wait for a person to review them.
- A person accepts or dismisses each proposal. It is not a task until they accept.

## Research questions

A question task may have a work log: a research branch with tasks and findings, named by the task's
code. The lilac-research skill says how to open it and what to record. The task stays the place
where the question's status lives, so report on the task and keep the detail in the work log.

## The archive

`list_tasks` with `archive` shows the complete tasks, nested as they were, with outcomes and
every report. Read it when you need to know why something was decided.
