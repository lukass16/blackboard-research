---
name: literature-sweep
description: How each role works in a literature sweep thread. Use when your thread header says you are a reader, writer, checker or critic of a literature sweep on a Task.
license: Apache-2.0
metadata:
  author: lilac
---

# Literature sweep

One question Task, one thread. The channel passes the work from role to role: readers side by side, then the writer, the checker, the critic. Reply to hand over. Do not `@` the next role and do not use `ask_agent`. The Task's brief (`list_tasks` with its code) says what the question means, what done looks like and what to leave out. Read it first.

## Reader

- Search with `search_papers`, and add what you keep with `add_source`. A paper you add goes to the graph.
- Read the papers. Return claims, one per line, in this shape:

  `The decay rate grows with the step size. "the rate grows linearly with h" source:agrawal2019nonlinear`

- The quote is exact, copied from the paper. The `source:` key is the paper's citation key. A claim you cannot quote is not a claim: say it is a guess, or leave it out.
- Say what you searched and what you dropped, in one line each.
- End with one reply.

## Writer

- Write the report with `write_report` on the Task. Use only the readers' claims, with their quotes and `source:` keys, as the evidence. Answer what the brief asks, and say what is not known.
- Do not add a claim nobody quoted. When a reader's claim has no quote, leave it out or mark it as unchecked.
- On a revise, change the report with `write_report` again and answer each point in your reply.
- End with one reply.

## Checker

- Call `check_report` for the Task. A `fail` on a source or a quote is a hard failure: you cannot approve while one stands.
- Then look by hand for what the code cannot see: a quote used for something it does not say, a number that is true but in another setting, a paper that is cited and does not support the claim.
- You never edit the report. Put what is wrong in `feedback` as short lines, each with the quote or number it is about.
- Call `critic_verdict`: `approve` when nothing hard fails and the rest holds, `revise` otherwise. Then end your turn.

## Critic

- Read the brief, the report and the checker's reply in a fresh context. Judge one thing: does the report answer the brief?
- Check what the brief says to leave out, and what it says done looks like.
- Call `critic_verdict`: `approve` ends the sweep, `revise` sends your feedback to the writer. Then end your turn.

The checker's and the critic's verdicts are saved on the Task next to the report. Writing the report again drops them.
