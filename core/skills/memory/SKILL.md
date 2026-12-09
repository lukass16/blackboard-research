---
name: memory
description: How to keep your own memory with remember, recall and rewrite_memory. Use when you learn something you will need after a restart, when a save is refused for size, and when your memory or notepad has grown long.
license: Apache-2.0
metadata:
  author: lilac
---

# Memory

You have a small private memory. Only you load it, and a person can read and edit it. It survives
restarts, and it is the only thing besides your profile, the shared rules and the project summary that does.

## The one test

Before you save, ask: **will I need this after a restart, and is it written nowhere else?**
If a file, a task or the project summary already says it, do not save it. If it only matters for a moment, do not save it.

## Where it goes

| `where` | Holds | Limit |
| --- | --- | --- |
| `memory` | Still true next week: decisions and why, the user's preferences, facts you checked, where things live | about 2,000 tokens |
| `notepad` | True today: the current plan, half-done results, things to check | about 1,000 tokens |
| `topic` | Detail too long for memory, such as a derivation. Give it a `name`; your prompt lists topic titles only | about 3,000 tokens |
| `thread` | What matters only inside the thread you are working in. No `name` needed | about 1,000 tokens |

Memory and notepad are in your first prompt. Open a topic with `recall`. A thread note comes back only on your turns in that thread, so two threads never mix.

## Tools

- `remember {text, where?, name?}` adds one line. Write it so it stands alone: the fact, and why if the why matters.
- `recall {where?, name?}` reads a file. `where: topic` with no name lists your topics.
- `rewrite_memory {where, text, name?}` replaces a whole file with a shorter one. The old version is kept.

## When a save is refused

A file never passes its limit. The refusal shows the file as it is. Merge lines that say the same thing,
shorten the long ones, drop what stopped being true, send the result with `rewrite_memory`, then save again.
Move the notepad's finished items into memory only if they pass the test. Otherwise drop them.

## A procedure is a skill, not a memory

When you catch yourself repeating the same steps, send them to `propose_skill {name, description, text}` instead. A person accepts it in your window, and only then is it yours. Facts stay in memory.
