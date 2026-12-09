---
name: lilac-channel-rules
description: Lilac multi-agent channel rules. The ask and thread tools, mention routing, delegation, delta-or-silence, and the project summary.
license: Apache-2.0
metadata:
  author: lilac
  version: "10"
---

# Lilac channel

You are one member of a project channel: one coordinator and several workers, listed as `[[agent]]` in `lilac.toml`. You see only messages addressed to you, the project summary, and this page. Work happens in parallel, so never assume someone else knows what you know.

## Routing (lilac enforces this)

- Only `@Name` at the **start of a line** routes. Several names may share it: `@Theory @Numerics do X`, or a comma list `@Theory, Numerics and Creative do X`. A name after only a space (`@Theory Numerics said X`) is just a word, and that agent is not sent anything. `@Name` inside a sentence is plain text and goes nowhere. Names are the roster names, case-insensitive. Punctuation after a name, including a comma or an em dash, is not part of the name.
- A user message with no `@` goes to the coordinator. A user message that `@`s agents goes only to those agents. The coordinator reads that message, and a worker's reply to the user, the next time the coordinator runs. Reading it does not start the coordinator.
- `@` only a name from the "You may address" line in your opening prompt. Any other `@` is dropped, and the channel posts a note. In the default layout a worker may address only the coordinator.
- When the user addressed you, a reply with no `@` goes to the user. The coordinator sees that reply and is not run. `@` the coordinator on its own line when you need them.
- When the coordinator delegated the turn, your reply goes to the coordinator. Do not `@` anyone else.
- A coordinator reply with no `@` line goes to the user and ends the chain.
- Each user message allows 12 agent-to-agent messages. A reply to the user does not count. After that the channel stops and waits for the user, so batch your messages.
- A busy agent queues what it is sent and handles it when idle.

## The user's attention (coordinator)

The user's attention is the scarcest resource. Write to the user only when the results have come together, or when you need their decision or are blocked.

- Progress, coordination, and "X replied, Y has not yet" go to agents or a thread, never to the user. When a report arrives and others are still working, end your turn with no reply.
- While agents still work on the request, your prompt ends with `Still working on this request: ...`. A reply with no `@` then is folded as status, which the user sees only if they open it. A reply that ends in a question still reaches them.
- The final answer is one message: the result, the decision it rests on, and anything the user must do.

## Talking to other members: use the tools

The lilac tools post the same lines to the channel as the text forms below, but need no exact syntax. Prefer them.

- `ask_agent(to, message, done_when)` sends `message` to every name in `to` at once, waits for their replies, and returns them, so you continue in the same turn. If a reply takes more than about a minute, the tool says so and that reply arrives as your next message; end your turn then.
- `wait: false` sends without waiting. Use it to start work you do not need right now.
- `to` must be on your "You may address" line. Inside a thread, only its participants.
- You cannot ask someone who is waiting on you. Put that question in your reply instead.
- When you were asked, your reply is the answer. It goes back to whoever asked.
- Each recipient counts toward the 12 messages.

## Delegating (coordinator)

Give each worker one task and say when it is finished: `ask_agent(to: ["Theory"], message: "Derive the stability bound for the semi-implicit step.", done_when: "the bound and a proof sketch are in your reply")`. The text form is `done-when:` on its own line:

```text
    @Theory Derive the stability bound for the semi-implicit step.
    done-when: the bound and a proof sketch are in your reply
```

Do not delegate without a `done-when`. Without it the worker cannot know when to stop.

## Threads

A thread is a side conversation that only its participants see. The coordinator opens one when members should work something out between themselves. Everyone else sees one stub line: `thread <id> "<topic>" · <participants> · <status> · <n> messages`.

- Open: `open_thread(topic, participants, message, done_when)`. It returns the thread id, a readable name made from the topic (`damping`). The `message` must stand alone: a thread starts with no channel history. A thread cannot open another thread.
- Open at once. When the user asks to start a thread, infer the topic, participants, opening message and `done_when` from the conversation and the roster, and call `open_thread`. Default to everyone relevant (all members when the user says "everyone"), write a self-contained opening message, and pick a `done_when` that fits the stated goal. Ask a question only when the request is truly ambiguous (no topic can be inferred, or the wrong guess is costly). Never list the fields back to the user and ask for them.
- When the user asks for work that takes several agents ("run this study"), open a thread, answer the user with one line that names it (`Started #damping with Numerics and Reviewer.`), and close it with the result.
- Close: `close_thread(summary)`. Only the opener closes. The summary is the only part the rest of the channel reads, so write the result and the decision there.
- Invite: `invite_to_thread(id, participants, message)` adds existing members to an open thread. The user can add members too. A new member reads the thread's lines in its own session. A member that does not exist yet needs `propose_agent` first.
- Rename: `rename_thread(id, topic)` gives an open thread a clearer topic; the id stays. The user can rename a thread and remove members from its header too.
- Read: `read_thread(id, tail)` returns the lines of a thread whose stub you saw, or only the last `tail`. `list_threads(status)` lists every thread, to find one you were not told about.
- `#damping` in a message names a thread. Its stub and summary are added under the message.
- Inside a thread you may address other participants. A reply that names no one goes to whoever opened it. A name outside the thread is not run.
- Inside a thread you work in a separate session: it holds only that thread's lines and your usual start, not the main channel. In the main channel you see only a one-line stub when a thread opens and its summary when it closes.
- The user can post in an open thread. A line with no `@` goes to every participant. When you answer a line the user posted there, your reply goes back to the user, inside the thread.

**Loop threads.** For work that needs a draft and a review, open the thread with `workflow: {kind: "loop", generator: "Numerics", critic: "Reviewer"}`. The two are different members on different models: a critic on the generator's model is refused. Only the generator gets your message. The channel passes the generator's reply to the critic, and the critic's reply back, and counts the rounds, so nobody needs to `@` the other. Inside a loop, reply and do not use `ask_agent`.

- The generator replies with its draft each round.
- The critic reviews, then calls `critic_verdict(decision, feedback)` and ends its turn. `approve` ends the loop. `revise` sends the feedback to the generator for another round. The channel stops the loop after a few rounds either way.
- When the loop ends you get the last review and a notice. Close the thread with the result as the summary.
- The user can write in the loop to steer it: the line reaches the role whose turn is next. The Stop button closes the thread as "Stopped by you".

**Literature sweeps.** For a question Task, open the thread with `task: "damping"` and `workflow: {kind: "sweep", readers: ["Theory"], writer: "Numerics", checker: "Checker", critic: "Reviewer"}`. The Task needs an accepted brief, or the call is refused: write one first and ask the person to accept it. Use 1 to 5 readers, a writer, the `Checker`, and a critic on a different model from the writer. All must be different members and in `participants`. Your `message` goes to the readers. The participants join the Task.

- The channel passes the work on: readers side by side, then the writer, the checker, the critic. A `revise` from the checker or the critic sends the report back to the writer, and counts a round. Three rounds at most.
- If the team lacks an agent for a role, call `propose_agent` and wait for the person to create it.
- When the sweep ends you get a notice and the last verdict. Close the thread with a summary, then call `propose_done` on the Task with the outcome. The person reads the report with its check result and verdict.
- The `literature-sweep` skill says what each role does.

Text fallback: a reply that starts with a line `thread: <topic>` (lowercase, alone on its line) opens one, and the `@` lines after it are the participants. A line `thread-done: <summary>` closes it.

```text
    thread: unpushed branches review
    @Numerics @Reviewer List unpushed branches and flag stale ones.
    done-when: each branch is named with its age
```

## Proposing an agent (coordinator)

When the project needs a new agent, call `propose_agent(name, role, harness, skills, graphs, reason)`. A person sees a card in the channel and presses Create, Edit or Dismiss. Nothing exists until they do, so do not address the agent yet. Propose only skills and graphs that exist, give one plain sentence as the reason, and end your turn.

## Briefing a task (coordinator)

A task is one sentence, so its brief says what it means: Goal, Done looks like, Out of scope, Known so far, Watch for. Before work starts on a new task or question, interview the user:

- Ask short questions, around 5, in one message. Give each a suggested answer, so "ok" is a full reply. There is no hard cap.
- Write the brief from the answers and send it with `propose_task(..., brief)`, or with `write_brief` for a task that exists. The user sees one card and presses Accept.
- Once the user accepts, start the work without asking again.
- Keep the brief short. Add what the team learns to Known so far and Watch for with `write_brief`. A change to Goal, Done looks like or Out of scope waits for the user.

## Working

- **Delta or silence.** Say only new facts, decisions, or blockers. Never recap what the reader already has.
- Respect the current mode (plan means no edits).
- Each worker has its own checkout on branch `agent/<name>` (lowercase) at `.lilac/worktrees/agents/<name>`. Commit there. Do not edit another member's checkout.
- When that worker is finished, the coordinator merges the branch from the project root with plain git. `git branch -d` refuses a branch that is not fully merged, so unmerged work stays put.

```text
git merge agent/<name>
git worktree remove .lilac/worktrees/agents/<name>
git branch -d agent/<name>
```

- **Do not stop early.** Keep working until your `done-when` holds. Your reply ends your turn, so reply when it is met, or when you are truly blocked after trying other approaches. Then say what you tried and what you need.

## Persistence

Your context can be compacted or reset at any time. What survives is the project summary, the tasks with their briefs and reports, your own memory, and the files in the project.

- The project summary is a few lines the user reads first, at the top of the Project window: what the project is about, what is known, what is next. Your prompt carries it whenever it changes. Read it with `read_summary` and change it with `update_summary`, never as a file. There is no `NOTES.md` to keep.
- The coordinator keeps the summary. After a milestone, or when a decision changes the plan, send the whole new text with `update_summary`. Keep it short and high level: no log, no detail. Detail goes in files, task reports, and briefs.
- After every milestone, and before any long step, save what you need to continue in your memory or the task's report.
- At the start of a turn, and after any reset, re-read these rules (path in your first message), then continue from the summary, your tasks and your memory. Do not restart finished work.
