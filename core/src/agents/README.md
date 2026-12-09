# Agents

This folder is the agent layer. A command typed in the chat becomes a live session with a
process on this machine, inside the project folder. The rest of lilac does not know which model
or vendor is on the other side of that process.

The [Agent Client Protocol](https://agentclientprotocol.com) (ACP) is that conversation:
newline-delimited JSON-RPC over the process's stdin and stdout. An **ACP session** is one agent
process plus one of those conversations. A **trace** is the append-only log of it, tagged by
agent name. A **permission request** is the agent pausing before it runs a command or edits a file.

## Flow

UI → core → orchestrator → ACP session → agent process → events → trace → UI.

1. The chat sends `command/send`.
2. The orchestrator reads `@name`. Plain text goes to the default agent, the first one in `lilac.toml`.
3. That name has one session. The first command starts it: spawn the process, `initialize`, then `session/new` with the project folder as the working directory. When the project has a `pyproject.toml`, the process inherits that Python environment (`PATH` starts with `.lilac/env/bin`, `VIRTUAL_ENV` points at `.lilac/env`), so a command the agent runs uses that `python`. The session includes the `lilac` MCP server, so the agent can read and write questions, tasks, and findings through the core. A short guide on that session asks for a tweet-length question and a one-sentence finding. That guide, the skills, and the map are **context providers**; see [`context/README.md`](../context/README.md).
4. `session/prompt` carries the text. The context providers attach the project map on the first prompt, and again when a note or a question has changed it. The same Markdown is `.lilac/map.md`, which the agent can read on its own. The agent streams `session/update` events: message text, tool calls, file diffs.
5. When the agent needs consent it calls `session/request_permission`. The permission policy runs first. A read inside the project (notes, `.lilac/`, worker worktrees) is allowed with no card, in every mode. A read in a folder listed under `[access]` is allowed the same way. `scope = "machine"` allows a read on the rest of the computer except `~/.ssh`, `~/.aws`, and `~/.gnupg`. `ask` and `plan` show a card for anything else, instead of refusing it in silence. `plan` also shows a card when the agent asks to leave plan mode; Approve switches that member to `agent`. `agent` allows edits and commands inside the project and still asks for an outside path or a destructive command. A fresh project defaults to `agent` at `full` access, in every build. `[permissions] mode` in `lilac.toml` is the project default. `[permissions] level` is separate: `default` (the gate above) or `full` (never ask while the mode is `agent`, including `rm -rf` and a path outside the project). Ask and Plan still show a card for an edit at `full`. Each member's mode is in `.lilac/permissions.json` and can change mid-conversation. Claude and Codex receive the mode as `session/set_mode`: full access in Agent is Claude `bypassPermissions` and Codex `agent-full-access`. OpenCode has no session mode, so full access restarts it with `permission` set to `allow`. Extra folders go out at launch. Claude Code gets them as `additionalDirectories` (`--add-dir`). Codex adds them to the sandbox writable roots. OpenCode allows the read with `external_directory` and still asks before an edit there. Changing `[access]` starts the next session. A prompt that still arrives is auto-approved. The chat shows Approve, Always allow this, and Deny only for what the policy still asks. `permission/respond` selects the matching option and the agent continues. Always allow is remembered in the same file.
6. Each step is a trace event. The core pushes `trace/event`. The chat shows the reply, and the steps sit under a toggle.
7. The same stream builds the agent tree (`.lilac/agent-tree.json`). A Task or Agent tool call, or OpenCode's `task` tool, becomes a subagent under the turn. A channel `@` mention writes a `delegate` trace event, and that hangs the callee's turn under the caller. The Agents window reads it with `agents/tree` and live `agents/activity` pushes.

`@claude` and `@opencode` do not share a process. Their events stay labeled in the trace.

## Files

```text
registry.ts      names to launch commands, from lilac.toml, plus the built-in echo
providers.ts     `provider` + `model` to the agent's own settings (OpenRouter, Codex)
login.ts         `prepareSessionEnv`: subscription login first, API key only when that login is missing
login-request.ts agent-started CLI login: the page and the one-time code, never the token
login-mcp.ts     `request_login`: MCP URL elicitation, then a one-line result
session.ts       ACP client: spawn one process, open one session, forward events
permissions.ts   approve or deny, mapped onto the options the agent offered
echo-agent.ts    ACP agent that repeats the prompt, for a run with no model
tree/            ACP updates → the agent tree (subagents and delegations)
```

## Configuration

Agents are tables in the project's `lilac.toml`. The core does not special-case a vendor.
Three agents ship ready to launch, because the core depends on their packages:

| Agent | Command | Package |
| --- | --- | --- |
| `claude` | `claude-agent-acp` | [`@agentclientprotocol/claude-agent-acp`](https://www.npmjs.com/package/@agentclientprotocol/claude-agent-acp) |
| `codex` | `codex-acp` | [`@agentclientprotocol/codex-acp`](https://www.npmjs.com/package/@agentclientprotocol/codex-acp) |
| `opencode` | `opencode acp` | [`opencode-ai`](https://www.npmjs.com/package/opencode-ai) (OpenCode, MIT) |

```toml
[agents.claude]
command = "claude-agent-acp"

[agents.claude.env]
ANTHROPIC_MODEL = "claude-haiku-4-5"

[agents.codex]
command = "codex-acp"

[agents.opencode]
command = "opencode"
args = ["acp"]

[agents.opencode.env]
OPENCODE_CONFIG_CONTENT = '''{"model":"anthropic/claude-haiku-4-5","small_model":"anthropic/claude-haiku-4-5","provider":{"anthropic":{"options":{"apiKey":"{env:ANTHROPIC_API_KEY}"}}}}'''
```

The API key is the `ANTHROPIC_API_KEY` environment variable of the process that starts the core.
The Claude adapter reads it directly. OpenCode reads it from that variable
and from `{env:ANTHROPIC_API_KEY}` inside `OPENCODE_CONFIG_CONTENT`. Leave the key out of `lilac.toml`.

## Plan login

Claude Code and Codex prefer the official CLI's subscription login (`claude` / `codex login`).
lilac asks `claude auth status` and `codex login status` at session start and in Settings.
Settings and an empty channel offer Log in. That opens the Terminal tab and runs
`claude auth login` or `codex login`. Finish in the browser. Lilac does not read the token.
When the command exits, or when you click Refresh, lilac asks for status again. An API key
remains the fallback when that login is missing.

A channel member can start the same login itself with the `request_login` tool. That runs
`gh auth login`, `claude auth login`, or `codex login --device-auth`, or opens an https page
the agent names. The MCP client opens the page in the system browser. A one-time code, when
the CLI prints one, is shown in that prompt for the person to type on the page. The CLI stores
the credential. The tool replies with one short line and no token.
Which program that is comes from the roster member's `harness` field (`claude-code`, `codex`,
or `opencode`). A member named Theory with `harness = "codex"` is Codex. The member's name
and the command string are not used. `prepareSessionEnv` in `login.ts` builds the child
environment for that launch: provider settings such as `CODEX_CONFIG`, the plan-login choice,
and the list of key variables to drop. The chat and the channel both start through `launchAgent`,
which calls it. `commandForHarness` is the matching ACP command. Codex is `codex-acp`.

`login.ts` is the only module that reads subscription credentials. The raw CLI text stays there.

A Claude.ai subscription (`authMethod` `claude.ai`) or a Codex "Logged in using ChatGPT" line
means the agent process does not receive `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN`,
`OPENAI_API_KEY`, or `CODEX_API_KEY`, even if one is saved or exported. Both CLIs would
otherwise bill the key instead of the subscription. Codex is pointed at its ChatGPT auth
method (`DEFAULT_AUTH_REQUEST`). When that login is missing, lilac falls back to the saved
API key, and Codex is pointed at the `api-key` method. OpenRouter is unchanged: it always
needs its own key. An explicit `[agents.<name>.env]` entry still wins. The omit list applies
only to that harness's child.

A key that is not scoped to a single workspace must also name the workspace. Export
`ANTHROPIC_CUSTOM_HEADERS` as `anthropic-workspace-id: wrkspc_...` before starting the core.
The Claude adapter adds that header to its requests. For OpenCode, put the same id on the
provider, with the value `{env:ANTHROPIC_WORKSPACE_ID}`:

```json
"provider": {
  "anthropic": {
    "options": {
      "apiKey": "{env:ANTHROPIC_API_KEY}",
      "headers": { "anthropic-workspace-id": "{env:ANTHROPIC_WORKSPACE_ID}" }
    }
  }
}
```

A key created for one workspace does not need the header. The id is on the Claude Console
workspaces page, or from `GET /v1/organizations/workspaces` when the key is allowed to list them.

The built-in `echo` agent is registered in code and needs no key. `@echo hello` exercises the same path
with no model. A prompt that starts with `! ` runs the rest as a command in the session environment,
so `@echo ! python -c "import numpy"` checks the project Python with no model. A prompt
`task {"subagent_type":"Explore","description":"Look around","prompt":"List the files."}` streams one
subagent the way Claude Code does, so the tree can be tried with no key.

Another ACP agent is another table. `command` is anything on `PATH`, or a bare name installed next
to the core. `args` and `env` are optional. Values in `env` override the shell for that process only.

## Models through OpenRouter

[OpenRouter](https://openrouter.ai) is an OpenAI-compatible gateway to many open and closed models,
with a spend limit per key. Two fields on an agent table point it there. lilac writes the settings
the agent already understands, so nothing is hand-rolled on top of OpenCode or Claude Code.

```toml
[agents.opencode]
provider = "openrouter"
model = "qwen/qwen3-coder"   # an OpenRouter model id; `lilac models` lists good ones

[budget]
max_usd = 2.00               # optional per-project cap, see below
```

`command` may be left out for `opencode` (`opencode acp`), `claude` (`claude-agent-acp`), and
`codex` (`codex-acp`). An explicit `[agents.x.env]` entry still wins over what lilac writes.

**Codex.** `provider = "openai"` and `model` become `CODEX_CONFIG`, a JSON object Codex merges
over its own config (`{"model":"<model>"}`). The key is not in that JSON. With no subscription
login, lilac sets `CODEX_API_KEY` from `OPENAI_API_KEY` (the environment, then the app config
file). Settings shows the login state, can start the official CLI login in the Terminal, and can
save the fallback key.

**OpenCode.** lilac sets `OPENCODE_CONFIG_CONTENT`, OpenCode's inline config, to
`{"model": "openrouter/<model>", "provider": {"openrouter": {"models": {"<model>": {}}}}}`
(plus `small_model` and `autoupdate: false`). OpenCode has a built-in `openrouter` provider that
reads `OPENROUTER_API_KEY` itself, so no key is in the config. Listing the model under `models`
lets an id missing from OpenCode's catalog still resolve. The inline config is merged by OpenCode
over the project's own `opencode.json`, and nothing is written into the project.

**Claude Code** (optional). Claude Code follows `ANTHROPIC_BASE_URL`. For `provider = "openrouter"` lilac
sets `ANTHROPIC_BASE_URL=https://openrouter.ai/api` (no `/v1`), blanks `ANTHROPIC_API_KEY`, and sets
the model variables. The key goes in `ANTHROPIC_AUTH_TOKEN`. OpenRouter documents this path as
reliable for Anthropic models only, so lilac accepts `anthropic/*` ids here and refuses others;
use OpenCode for open models. Claude Code asks for up to 32000 output tokens, and OpenRouter refuses
(HTTP 402) when the key or account cannot cover that; on a small balance set
`CLAUDE_CODE_MAX_OUTPUT_TOKENS = "2000"` in `[agents.claude.env]`.

### Keys

A key is never in `lilac.toml` or the project. The core looks in order at:

1. the `OPENROUTER_API_KEY` environment variable of the process that starts the core;
2. `keys.json` in the app config dir (`~/.config/lilac` on Linux, `~/Library/Application Support/lilac`
   on macOS, or `$LILAC_CONFIG_DIR`): `{"openrouter": "sk-or-..."}`. The core writes it `chmod 600`
   and refuses to read it if other users can.

`keys/set` (an RPC the settings window can call) writes the file; `keys/status` says where each key
comes from and never returns it. The stores are a list in `core/src/models/keys.ts`, so a macOS
Keychain or libsecret store is one more entry.

The key is added to the agent process environment at session start, and nowhere else. The trace
scrubs it: every key handed to an agent is registered, and key-shaped text (`sk-or-...`,
`sk-ant-...`, bearer tokens) is redacted from every event. The agent can still read its own
environment, as any program can; set a spend limit on the key at openrouter.ai.

### Catalog and budget

`lilac models` (CLI) and `models/list` (RPC) list a few recommended open models with context
length and price per million tokens, from OpenRouter's public models API (no key). A recommended
id that has left the live catalog is skipped. `openrouter.ai` is in the default `[network]` allowlist.

`[budget] max_usd` caps spend per project. lilac reads the key's `usage` from `GET /api/v1/key`
(credits, USD) before and after each OpenRouter turn, adds the growth to a total saved in
`.lilac/spend.json`, and traces `spent / max` as a `budget` event after the turn. A turn is refused
once the total reaches the cap. The check runs between turns, so one turn can overshoot; the
key's own limit on openrouter.ai is the hard stop. Other use of the same key counts too. OpenRouter updates `usage` up to about a minute after a request, so
the figure in a turn's `budget` event can miss that turn; the next reading includes it.

For tests and gateways, `OPENROUTER_BASE_URL` replaces `https://openrouter.ai/api/v1`.
`core/src/models/fake-openrouter.ts` is a local stand-in (models, key, streamed chat completions),
so the tests run real `opencode acp` with no key and no cost.

## Another provider

Anything else is configuration too. For Anthropic through your own gateway, set `ANTHROPIC_BASE_URL`
in `[agents.claude.env]`; for another OpenCode provider, write `OPENCODE_CONFIG_CONTENT` yourself.
