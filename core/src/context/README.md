# Context

What an agent is shown is decided here, in one place. A **context provider** returns one piece of
text for an agent (the project map, the research rules, the skills list). The **registry** runs the
providers `lilac.toml` names, keeps what fits a **token budget** (about four characters per token),
and writes one trace event per outcome.

## How it flows

1. A session starts. The orchestrator asks for the `system` and `native` providers. `system` text is appended to the system prompt. `native` text is not sent: the agent loads it itself (skills are symlinked into `.claude/skills/`), but the registry still counts it. A skill named on an agent's profile is separate from this list. Its text is composed into the profile. An agent with none keeps the shared rules only.
2. Each turn, the orchestrator asks for the `prompt` providers. Text that changed since the last send to that agent is attached as an embedded resource. Unchanged text is skipped.
3. Every outcome is a `context` trace event: `injected` (with the text, token count, and hash), `dropped` (over budget, with the reason), or `error`. This is what the context-navigation study reads.

## Configuration

```toml
[context]
budget = 4000                              # tokens per injection; unset means no limit
providers = ["rules", "guidance", "skills", "map", "summary", "links"]  # order is priority; unset means all, in this order
links = ["https://example.org/docs", "arxiv:2105.01234", "doi:10.1000/xyz"]

[context.agents.opencode]                  # optional; replaces the two settings for one agent
providers = ["map"]
```

An unknown provider name stops the core at startup. An item that does not fit is dropped whole, never cut. A `native` item is counted but never dropped, because lilac cannot stop an agent loading its own skills.

A provider is also told how many tokens are left (`provide(agent, budget)`), so one with a long tail shortens itself instead of being dropped whole.

## Project context: the summary and links

A project's context is its folder plus what it links to outside it.

**Project summary** (`summary` provider). A few lines in `.lilac/summary.md`: what the project is about and where it stands. A person edits them at the top of the Project window. An agent reads them with `read_summary` and replaces them with `update_summary`. The provider sends the whole summary with that guidance. An older project that still has a short plain `NOTES.md`, and no summary yet, has that text copied in on open. The file is left where it is.

**Links** (`links` provider, `links/`). `[context] links` names web pages, arXiv papers (`arxiv:<id>` or an arxiv.org URL, PDF links included), and DOIs. Each is fetched once and cached as a row of the `library` graph, the literature layer's cache, so notes can `{cite}` it. A page is converted to Markdown; a paper is its abstract (the literature layer stores no PDFs, and a PDF on another site is refused with that reason). The provider lists each cached link as title, URL, one-line summary, and the file to read, within about 800 tokens.

Fetches go through the literature `Http` door with `networkGate` (`sandbox/network.ts`): a host on the `[network]` allowlist passes, any other host asks in the agent pane first, and every redirect hop is checked again. Remove a link with `context/links/remove` (the cached file stays, since a note may cite it).

| Request | Does |
| --- | --- |
| `context/links/list` | links with state: `new`, `fetching`, `cached`, `error` |
| `context/links/add` | save to `lilac.toml` and start fetching; progress arrives as `context/links/updated` |
| `context/links/remove` | unlink |
| `context/links/refresh` | fetch again, one link or all |

## Files

```text
provider.ts    ContextProvider, ContextItem, Placement, estimateTokens
providers.ts   the built-ins: rules, guidance (system), skills (native), map, summary, links (prompt)
registry.ts    ContextRegistry: choose, budget, dedupe, trace
links/         links.ts (config, fetch, cache), page.ts (HTML to Markdown)
```

## Add a provider

Implement `ContextProvider` (a `name`, a `placement`, and `provide(agent)`), add it to the list `main.ts` passes to the orchestrator, and name it in `[context] providers`.

## Analysis and Dream

`agents/analysis` breaks one channel agent's context into categories (profile, assigned skills, skill index, rules, style, notes, tasks, memory, conversation) from the texts the channel engine says it sent, with estimated tokens (`estimateTokens`). The harness's own base prompt is not counted.

`agents/dream` prunes it: the agent replies with its memory (`.lilac/memory/<Agent>.md`, sent on each session's first prompt), the previous memory, the pruned transcript and the breakdown are backed up to `.lilac/dreams/<Agent>/<time>/`, and the session restarts without the old conversation. Busy agents are skipped. The core dreams every agent at least once a day; the last dream per agent is in `.lilac/dreams/state.json`. See `channel/dream.ts`.
