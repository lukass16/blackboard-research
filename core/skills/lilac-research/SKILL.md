---
name: lilac-research
description: How to record research in a lilac project with the lilac tools. Use when the user asks a research question, plans the next step of an investigation, or has a result worth keeping, and before calling create_question, add_task, or add_finding.
license: Apache-2.0
metadata:
  author: lilac
---

# Recording research

A lilac project keeps its research as questions, tasks, and findings. The lilac tools write them,
because the core is the only git writer: a question becomes a branch and a commit. A raw file write
would skip that. Never write these records as files.

## Question

A research question is a question task in the project's tasks (see the lilac-tasks
skill). The task holds the sentence, its codeword, and its place in the tree. A research branch
holds the work: tasks, findings, and turns.

- One plain sentence that ends with `?`, at most 200 characters. A tweet, not an abstract.
- Read the project map first, then `list_tasks` and `list_questions`.
- If a question already asks this, add a task to it. Do not open a duplicate.
- `create_question` only files a proposal. Give it a codeword in `code`: the one word that names
  its subject, or two joined by a hyphen, such as `Damping`. Name its `parent` when it belongs under
  a task. A person accepts it, and then it is a task. You cannot add a task to it before that.
- `add_task` and `get_question` take the question's codeword. The first task starts the branch.

## Task

One next step toward a question. Add it before doing the work, so the history shows intent.

## Finding

One sentence of what the task showed. Add it last, once the numbers are in the note.
Say only what the run showed. Do not guess at causes you did not test.

## Order of work

1. `list_tasks` and `list_questions`, then reuse a question or propose one with `create_question`.
2. Once a person has accepted it, `add_task` for the step you are about to take.
3. Do the work. Keep the answer in the note, not in chat.
4. `add_finding` for the task.
5. When the tests answer the question, write its report with `write_report`. The lilac-tasks skill
   says what a report holds.
