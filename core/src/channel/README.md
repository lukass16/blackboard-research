# Channel

A project has one conversation that several agents share. You type in the app or the terminal. The core routes each line to one member of the roster. Members answer on that same conversation. The routing lives in the core, so a model cannot invent a path the roster does not allow.

## Where the code lives

```text
engine.ts       transcript, one lane per member, hop cap, ask_agent, thread tools
mcp.ts          ask_agent and the thread tools, served by the lilac MCP server
mentions.ts     split a line-start @ into blocks
roster.ts       [[agent]] tables, or the default roster
worktrees.ts    one git worktree per worker
run.ts          one ACP session per member
log.ts          append-only transcript at .lilac/channel.jsonl
transcripts.ts  one file per turn under .lilac/traces/transcripts, when Save agent transcripts is on
sync.ts         share the transcript with the project's other machines through the platform
headless.ts     lilac chat and lilac run
threads.ts      threads: parse `thread:` lines, fold the transcript into threads
format.ts       code-style lines for the web Code view and lilac chat
```

Members follow the rules in [`core/rules/SKILL.md`](../../rules/SKILL.md). A missing `.lilac/rules/SKILL.md` is filled from that file. An existing lilac copy with an older `metadata.version` is replaced, and the old text is kept as `SKILL.previous.md`. A file whose `name` is not `lilac-channel-rules` is never touched. A member's first prompt names that file by absolute path, and carries the project summary. The channel reads the rules every turn, and a running session gets the new text on its next prompt when the file changed.

## Roster

A **roster** is the list of members who may speak. Each member is an `[[agent]]` table in the project's `lilac.toml`. Exactly one table sets `coordinator = true`. A project with no `[[agent]]` tables uses Lead (the coordinator), Theory, Numerics, and Reviewer.

```toml
[[agent]]
name = "Lead"
role = "Coordinator"
harness = "claude-code"
color = "#e6e6e6"
coordinator = true

[[agent]]
name = "Theory"
role = "Theory"
harness = "codex"
color = "#8eb4d4"
```

The `name` field is what `@` resolves, and the `role` field is the label shown beside the name. A `harness` value is `claude-code`, `codex`, or `opencode`. Color may be omitted.

The coordinator works in the project root and merges from there. Each worker gets a checkout at `.lilac/worktrees/agents/<slug>` on branch `agent/<slug>`. The slug is the lowercased name. Characters other than letters and digits fold into one `-`, and a hyphen at either end is removed.

The raw chat (`.lilac/channel.jsonl`) and per-machine state (`sync.json`, `permissions.json`, `spend.json`, `dreams/`) are git-ignored. A project that committed them before gets them untracked once on open, and the files stay on disk. The trace (`.lilac/traces/core.jsonl`) is what the pane renders, and it keeps one older segment (`core.jsonl.1`). The core's stderr, harness stderr included, is appended to `.lilac/traces/core.stderr.log` and rotated. A saved turn transcript is a separate file per turn under `.lilac/traces/transcripts/<agent>/`: the prompt, tool calls, permission verdicts, MCP servers handed to the harness, harness stderr, and the time spent queued, spawning, and in each tool. Settings > General > Save agent transcripts turns that on. A dev core saves them until it is switched off. A packaged app does not, until it is switched on. Keys are scrubbed, the same way as the trace. The Worked row copies the file's path.

## Routing

Only `@Name` at the start of a line is a mention. Several names on that line share the text that follows. Each name may carry its own `@` (`@A @B`), or the names may be a comma or `and` list after one `@` (`@A, B and C`). A bare name joins the list only after a comma or `and`, and only when it is a member: after a space alone it is a word (`@Theory Numerics, do the math` reaches only Theory, and the channel says so in a notice). The same token later in a line is ordinary text. Names match without regard to case. Punctuation after a name is not part of the name. A name that matches no member is a channel notice, and the line is not sent to anyone else. A user `@` does not also start the coordinator. Words before the first `@` are a separate message to the coordinator, and that message does start a turn. The coordinator's next prompt includes messages sent to workers, and worker replies to the user. Including those lines does not start a turn.

| From | May mention | What is recorded |
| --- | --- | --- |
| user, and the text has no `@` | the coordinator | `say` |
| user | any member | `say` |
| coordinator | any other member | `task` when the block has its own `done-when:` line, otherwise `say` |
| worker, and the user opened the turn, and the reply does not `@` the coordinator | the user | `say`, with `to` set to `user`. The chat shows that line to you. The coordinator sees it on a later turn and is not run |
| worker, and the reply `@`s the coordinator | the coordinator | `question` when the reply ends in `?`, otherwise `report` |
| worker, and the coordinator opened the turn | the coordinator | `question` when the reply ends in `?`, otherwise `report` |
| worker | another member the layout allows | `say`, or `task` when that block has its own `done-when:` line. The worker is woken. A reply with no `@` still follows who opened the turn |
| worker | another member the layout does not allow | a `notice` for you, `Theory can't reach Numerics in this layout`. That member is not woken |

`[channel] topology` in `lilac.toml` picks the layout. `central` (the default) is the star above: a worker may mention only the coordinator, and the coordinator may mention anyone. `full` is a mesh: any member may mention any other member. `custom` delivers only the `[[channel.links]]` edges. A link without `directed = true` goes both ways. A user message with no `@` still goes to the coordinator in every layout, and a user `@` still reaches any member. Each member's first prompt lists the names they may `@`. Changing the layout repeats that intro on the next turn.

Who opened the turn is one field on the router job, `origin`, with values `user` and `coordinator`. A user message sets `user`. A coordinator `@` sets `coordinator` on that worker's turn.

A coordinator reply with no `@` line goes to the user and ends the chain.

The user's attention is the scarcest resource, so the coordinator writes to the user only when the results have come together or it needs a decision. While another member still has a turn running or queued for the same user message, the coordinator's prompt ends with `Still working on this request: <names>`, and a plain reply is recorded as `status` instead of `say`. The chat folds a `status` line with the agent traffic, so it does not interrupt the user. A reply that ends in `?` stays a `say`, because it needs the user. The rules ([`core/rules/SKILL.md`](../../rules/SKILL.md)) tell the coordinator to end such a turn with no reply at all.

When the coordinator does write to the user, the words follow ASD-STE100 (Simplified Technical English, the `asd-ste100` skill) unless that profile sets `ste: false`. Workers stay off until the STE chip is on. The full text goes out with the first prompt, a one-line reminder follows on later turns, and a toggle or a skill edit is sent on the next turn the way an edited rules file is. The switch is not part of the composed profile, so it does not restart the process. The still-working line stays at the end of the prompt. STE does not change the choice to stay silent.

In the app, consecutive agent-to-agent lines (`@` asks, replies, `ask_agent` traffic) and `status` lines fold into one collapsed row, such as `Lead, Numerics, Reviewer · 4 messages`. Opening it reads every line. Lines to or from the user stay chat messages. `channelRows` in `web/src/workspace/channel.ts` does the grouping.

Each user message allows 12 agent-to-agent deliveries (`HOP_CAP` in `protocol.ts`). The next delivery is kept in the transcript and not run. The channel adds a `notice` whose text is `waiting for you`.

A busy member holds later mentions in its lane and runs them when the current turn finishes. Listeners receive a `queue` event with how many mentions are waiting.

## Asking with a tool

A member can also reach another member with the `ask_agent` tool on the `lilac` MCP server, instead of an `@` line. This is the **agents-as-tools** pattern: the caller blocks on the callee and gets its reply as the tool result, so who asks whom forms a call tree.

```text
ask_agent(to[], message, done_when?, wait?)  ->  channel/ask  ->  Channel.ask
```

- `to` is a list. Every callee runs in parallel on its own lane, and the tool returns their replies together as `Name: reply` blocks. One callee that is not allowed refuses the whole call before anything is sent.
- The ask is recorded as the same line an `@` makes (`task` with a `done-when`, `question` or `report` to the coordinator, else `say`), so the chat looks the same. It counts one hop and records a `delegate`.
- The callee runs on its lane. Its reply is appended as a line back to the caller, and its `@` lines are not routed.
- The caller waits at most `ASK_WAIT_MS` (50 s), because Codex and OpenCode cut MCP tool calls at 60 s. A slower reply, and every reply with `wait: false`, is delivered as the caller's next turn.
- The layout decides who may be asked. Inside an open thread, only its participants, and the lines stay in the thread.
- Asking a member who is waiting on you is refused, so two blocking calls cannot deadlock.

The MCP server learns its caller from `LILAC_AGENT`, which the channel sets per member. The single-agent chat does not set it and does not get the channel tools.

## Threads

A **thread** is a side conversation tied to a topic. Only its participants speak and read in it. The chat shows it as its own chat under a one-line header, with a reply box while it is open, and the summary under the header when it closes. Use one when members need to work something out between them without filling everyone's context.

A thread's id is a readable name made from its topic (`damping`; a second "Damping study" gets `damping-study`). Older logs may hold a number, which still works. A thread cannot open another thread. The coordinator opens and closes one with tools on the `lilac` MCP server:

```text
open_thread(topic, participants[], message, done_when?, id?)  ->  channel/thread/open   ->  { id }
close_thread(summary, id?)                               ->  channel/thread/close  ->  { id }
read_thread(id, tail?)                                   ->  channel/thread/read   ->  { text }
list_threads(status?)                                    ->  channel/thread/list   ->  { text }
invite_to_thread(id, participants[], message?)           ->  channel/thread/invite ->  { added }
rename_thread(id, topic)                                 ->  channel/thread/edit   ->  { id }
```

The user edits a thread from its header (Edit thread: rename, remove members), and the coordinator renames with `rename_thread`; both call `channel/thread/edit`. Each change is a notice in the thread with `renamed` or `removed` set, so a restart rebuilds the topic and participants. The opener cannot be removed.

The user can add members from the thread's header (`channel/thread/invite` with `from: "user"`), and the coordinator with `invite_to_thread`. A joined member is a participant from then on, and reads the thread's earlier lines in its own thread session. The line that says so is a notice in the thread with `invited` set, so a restart rebuilds the participants.

`close_thread` without an id closes the thread of the current turn, or else the opener's latest open thread. `read_thread` returns the stub, every line, and the summary, so any member can fetch a thread it was not in.

Agents outside a thread see only its **stub** in their prompts, on the open and close lines:

```text
(thread unpushed "unpushed branches review" · Lead, Numerics, Reviewer · open · 3 messages) Opened. read_thread("unpushed") shows its lines.
```

Each agent has one session for the main channel and one for each thread it works in. A thread session holds only that thread's lines (and the usual start: profile, rules, notes, tasks), so a thread no longer fills the main context of its participants, who see only the stub and the summary there. The thread session closes with the thread. After a restart, a thread session reloads only that thread's lines. The text form below still works, for the user and as a fallback for the coordinator:

```text
thread: unpushed branches review
@Numerics @Reviewer
List unpushed branches and flag stale ones.
```

A `thread:` line, at the start of its own line, opens a thread. The same word after an `@` list is only text. The members named on the `@` lines after it, and the opener, are its participants. The coordinator and the user can open one. Inside it, participants may `@` each other. A reply with no `@` goes to the opener, or to the user when the user opened it. A name outside the thread gets a notice and is not run.

The user can post in any open thread: `channel/send` with `thread` set to its id. A line with no `@` goes to every participant. `@Name` picks participants, and a name outside the thread gets a notice in the thread. A participant's plain reply to that line goes back to the user, inside the thread. `thread-done:` from the user closes the thread, whoever opened it. A closed thread refuses new lines.

The opener ends it with a `thread-done:` line. The text after it, to the end of the reply, is the summary. The summary is the only part non-participants read. A line that was still waiting for a participant when the thread closed is not run.

### Loop workflow

`open_thread` takes `workflow: {kind: "loop", generator, critic}` (two different participants; a critic on the generator's model is refused with an error). Only the generator gets the opening message. A reply from a loop role is passed on by the core: generator to critic, critic back to the generator. The critic ends its review with `critic_verdict(decision, feedback)`: `approve` ends the loop, `revise` starts another round. A critic reply with no verdict counts as `revise`. `workflow.ts` holds the stop rule (`endsLoop`), the one seam where another verdict can join later.

Rounds are the lines carrying a `verdict`, counted from the log, so a restart continues in the round it was in. The core's own bound is 4 rounds (cap 8), not a setting. When the loop ends, the opener gets the last review and a notice, and closes the thread with a summary. A user line in a loop goes to the role whose turn is next. `channel/thread/stop` (the Stop button) cancels the running turns and closes the thread as "Stopped by you". A thread has its own budget of 24 agent-to-agent messages since the user's last line in it, apart from the main channel's 12.

### Sweep workflow

`open_thread` also takes `workflow: {kind: "sweep", readers, writer, checker, critic}` and `task`. A sweep is one thread on one question Task (see `core/src/tasks/`). The core refuses it when the Task has no accepted brief, or when `task` is missing, and puts the participants on the Task. The readers (1 to 5) get the opening message side by side. Each reader's reply goes to the writer, which wakes when the last one has answered. The writer's reply goes to the checker. The checker's and then the critic's verdict (`critic_verdict`) sends the report back to the writer (`revise`, one round) or on (`approve`). The critic's `approve` ends the sweep, and so does the last round's `revise`: 3 rounds, cap 6, so a full sweep with 5 readers is 23 lines, under the thread's budget of 24.

`nextInSweep(workflow, lines, opener)` in `workflow.ts` is the one rule, a pure function of the lines, so a restart continues at the stage it was in. `foldThreads` shows it as `stage` (`read`, `write`, `check`, `critic`), `waiting` (who it waits on) and `round`. A user line in a sweep goes to whoever it waits on. The writer, checker and critic differ from each other and from the readers, and a critic on the writer's model is refused. A reply that is not from the member whose turn it is gets the ordinary thread routing.

A verdict in a Task thread is saved as the Task's review (`tasks/writeReview`: the checker's as `check`, the critic's as `critic`). The checker's `approve` is refused while `check_report` has a hard failure (a source or a quote that does not hold), so it can only revise. The `Checker` agent is in the default roster, one `DEFAULT_ROSTER` line. A project with its own `[[agent]]` tables has none, so the lead proposes one with `propose_agent`. The skill `core/skills/literature-sweep/SKILL.md` says what each role does.

The coordinator changes existing agents with `edit_agent` (harness, provider, model, effort for one or more names). It merges onto each roster row and calls `agents/edit`, the same save as the Edit agent dialog, so the coordinator never edits `lilac.toml` by hand or asks first. A busy agent is reported and the rest still save.

### Cost and pausing

A turn in a thread on a Task is counted to the Task (`tasks/cost.ts`). A loop or sweep whose Task is at its limit takes no further turn: the core adds one `Paused: ...` notice (`hold: "paused"`) and drops what was queued. `foldThreads` shows `paused` from the log, so a restart stays paused. `channel/thread/continue` (the Continue button) grants the Task the same amount again, adds a `hold: "continued"` notice and sends the line each role was waiting on. A thread with no workflow only counts.

A thread is not stored on its own. Each line carries a `thread` id, and `foldThreads` rebuilds every thread from `.lilac/channel.jsonl`. The two `thread` lines (`threadStatus` `open` and `closed`) mark the start and the end.

## Commands

`lilac chat` prints the channel and reads lines until `/exit` or `/quit`. `lilac run` sends one message and exits when every turn has finished.

```text
lilac chat [--project <dir>] [--permissions allow|deny|ask|plan|agent]
lilac run "<task>" [--project <dir>] [--permissions allow|deny|ask|plan|agent] [--timeout <seconds>]
```

`--permissions` selects the same mode as the chat (`ask`, `plan`, `agent`). The default is `deny`, which is `ask` at the default access level, plus a refusal of anything that mode still prompts for. `allow` is agent at full access: the policy does not ask, and the harness is told not to ask. A bare mode stays at the default level and refuses leftovers, because the terminal has no card. Reads inside the project are allowed either way. `accept-edits` and `auto` are old names for `agent`, not for full access. The `--timeout` flag is seconds, and only `lilac run` reads it. `0` waits with no limit. The default is 1800.

Both commands use the same WebSocket methods as the app.

| Method | Does |
| --- | --- |
| `channel/send` | queue a user message, or with `thread`, a line in that open thread |
| `channel/history` | return the transcript |
| `channel/settled` | wait until the lanes are idle |
| `channel/ask` | `ask_agent` from a member's MCP server |
| `channel/thread/open`, `channel/thread/close`, `channel/thread/read`, `channel/thread/list`, `channel/thread/verdict`, `channel/thread/stop`, `channel/thread/invite` | the thread tools from a member's MCP server |
| `channel/event` | push each new message, queue change, and hop count |

## Sync

A project can follow a platform project (`.lilac/sync.json`: server, project id, this machine's tag, the last number pulled, how many log lines were sent). Every machine keeps its own `channel.jsonl`. The platform holds the lines in the order it received them and never reads the text. `sync.ts` runs two loops: pull the lines after the last number (a long poll, so a new line arrives within seconds) and import them with no turn, and send the lines written here in batches, scrubbed of keys. A failure backs off and retries, and a resend adds nothing because the platform skips ids it has. While synced, new ids read `<tag>.<n>` so two machines never mint the same one, and an agent cannot be renamed because shared history cannot be rewritten. The switch is the file itself: Settings > General > Sync chat (`sync/on`, `sync/off`, `sync/delete`, and `sync/updated` for the status) and `lilac sync on | off | status | delete` both only create or remove `.lilac/sync.json`, and a running core follows it. Turning it on needs a signed-in account; `delete` removes the platform's copy, and a core that finds its copy gone turns sync off. The wire shapes are in [`remote/wire.ts`](../remote/wire.ts) (`SyncProject`, `SyncLine`).

### Placement

Each agent runs on exactly one machine. The platform project has a **home** (where the lead and the tasks live) and `placements` (agent name to an environment); an agent not listed runs at home. Placement is personal to the project, so it lives on the platform, not in `lilac.toml` and not in git. A third loop in `sync.ts` reads `GET /v1/projects/:id` every 30 seconds and compares `rev`, and keeps a cached copy in `sync.json` so a core that starts offline still knows. The channel asks `runsHere(agent)` before it queues a turn. For an agent placed elsewhere it queues nothing: the line is already in the log and syncs, the other machine runs it, and the coordinator's prompt lists the agent as still working until a line from it arrives. Edit agent > Runs on (`sync/place`) changes it, and a badge by the name in the sidebar shows where.

### Remote turns

The machine an agent is placed on runs its turns. After each pull, `sync.ts` hands the channel (`runImported`) every line another machine wrote for an agent that runs here (kinds `say`, `task`, `report`, `question`; a line this machine wrote was already routed). Each starts a request of its own, with the hop count the line carries (`hops`), so a request that crosses machines keeps one budget. A reply to the lead is written here and syncs back, and the lead's machine runs it as its next turn. A line from one worker to another is an ask: the reply goes back to the asker. `sync.json` keeps `ran` per agent, the log position already looked at, saved before the turn starts, so a restart runs nothing twice. An agent with no entry starts after its own last line, which is what a fresh clone needs. Nothing runs until the platform has said where agents run.

### Branch travel

A worker's commits live in its `agent/<name>` branch, which is git, not chat, so it travels through the project's git remote. After a turn of an agent placed on another machine, that machine pushes the branch (`pushAgentBranch`) before the reply is routed. Before the lead's next turn at home, the home machine fetches the branches of agents placed elsewhere into local `agent/<name>` (`fetchAgentBranches`, fast-forward only), so merging works as for a local worker. Both run as `turnHooks` in the engine. With no git remote, or a failed push or fetch, the channel gets a notice that says what is wrong, and the turn goes on.

### Adding an environment

With sync on, Settings lists the online environments. Adding one calls `sync/join`, which asks the platform to create the project there with this `projectId` and the repo's `origin` URL (`joinEnvironment` in `sync.ts`). The worker clones it, writes `sync.json` (`followSyncProject`), and keeps its core running with no app attached, so lines are pulled and agents run while every app is closed. It reuses a clone that already follows the project, so joining twice is safe. A project needs a git remote to join; an older worker is told to run `lilac update`. Only the home machine records tasks: elsewhere the task writes are refused (`tasks/home-only.ts`) and the lead at home records what is said in the channel.

## Access

Workers use the same `[access]` grant as the chat. The project folder is each member's starting point. The coordinator's working directory is the project root, and a worker's is its worktree. `scope = "folders"` adds the `dirs` list. `scope = "machine"` allows a read anywhere on the computer except `~/.ssh`, `~/.aws`, and `~/.gnupg`. A write outside the project still follows the permission level. Changing the grant drops the live session, because Claude Code, Codex, and OpenCode read the extra folders when they start.

## Add a member

Add one `[[agent]]` table. Pick a harness that already exists. `claude-code` reads `[agents.claude]`. `codex` reads `[agents.codex]`. `opencode` reads `[agents.opencode]`. Leave `command` unset to launch the built-in adapter. Set `command` when the binary is somewhere else. Launch, plan login, and provider keys are in [`agents/README.md`](../agents/README.md).

## Add a harness

A **harness** is the ACP process a member runs. The channel does not know the vendor. To add one:

1. Add the name to `Harness` in `protocol.ts`.
2. Add its command to `HARNESS` in `agents/providers.ts`. `commandForHarness` is what a member launches when the table sets no command.
3. Allow the name in `roster.ts`.
4. Add a label to `HARNESS_LABEL` in `web/src/workspace/channel.ts`. The hub reads that same map.

The `openChannelSessions` function maps `claude-code` onto the `[agents.claude]` table and every other harness onto `[agents.<harness>]`. A member named Theory with `harness = "codex"` is Codex. The member's name is not used to pick the process.
