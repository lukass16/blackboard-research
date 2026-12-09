---
name: widget-progress
description: You can generate a live progress bar. Use it for work that takes more than a minute or a few steps, so the user can see how far you are without asking. Hover shows the current stage, a click shows the stages and recent updates.
license: Apache-2.0
metadata:
  author: lilac
---

# Progress widget

A progress bar is a live widget for ongoing work. It is a row of stages. Hovering it names the stage you are in, and a click shows every stage and your recent updates. The user never has to ask how far you are.

It has no percent and no time estimate. Stages are the truth: name them well and keep them true.

## The loop

1. At the start of long work, `list_widgets`. If a progress bar for this job exists, update it. Otherwise `create_widget` with `kind: "progress"`, a `title` for the job, and an `id` slug (`train-run`).
2. Name 3 to 7 stages in the order you will do them. The first starts as active.
3. As work moves, `update_widget`: finish a stage and start the next in one call. Do it when it happens, not in a batch at the end.
4. Add one `update` line when something worth knowing happens (a result, a retry, a blocker). Plain words, no numbers that mean nothing.
5. Finish by marking the last stage `done`. The bar then reads as complete.

`create_widget` posts the card under your line, and `update_widget` redraws it in place and posts nothing. Never post a new message just to report progress: update the bar. Use `show_widget` only to bring the card back down the chat when it has scrolled away.

## Data

```json
{ "stages": ["Collect data", "Train", "Evaluate"] }
```

A stage is a name, or `{ "label", "state" }` with a state of `todo`, `active` or `done`. At most 20 stages.

## Ops

Send a list. It applies all together or not at all. A stage is its `id` (`s1`, `s2`, ...) or its label.

| Op | Fields |
| --- | --- |
| `stage` | `stage`, `state` (`todo`, `active`, `done`) |
| `add_stage` | `label`, optional `after` (a stage) |
| `update` | `text`: one line of news, at most 200 characters |
| `title` | `title` |

```json
[
  { "op": "stage", "stage": "Collect data", "state": "done" },
  { "op": "stage", "stage": "Train", "state": "active" },
  { "op": "update", "text": "Training on the 4,000 cleaned rows." }
]
```

## Rules

- One active stage at a time, unless you truly work on two things at once.
- If work goes backwards (a retry), set the stage back to `active` and say why in an `update`.
- If you stop or are blocked, leave no stage active and say so in an `update`: the bar then reads as idle.
