# Graph

A **graph** is a folder of Markdown rows, one file per thing you read. `lilac graph` adds rows, moves them between lists, fetches their metadata, finds the citations between them and edits them. `query` ranks rows for an agent, and the app's Knowledge window draws the graph as a timeline. The app, the site, Notion and Obsidian are views of the same folder.

`add` and `link` reach the network (through `core/src/literature/`'s `Http`, the one door to it), and `clone`, `pull` and `push` talk to the database. Every other command is local. There is no model call anywhere.

## The service verbs

An agent outside the app reaches a graph with an API token, not a clone: `login` (a device-style login the person approves on the site; the key is saved by `service/token-store.ts`) or `export LILAC_API_TOKEN=lilac_at_...`, then `LILAC_GRAPH=<name>`, and optionally `LILAC_SERVER`. `service/commands.ts` holds the verbs, and they go straight to the platform's graph service (the contract is `internal/graph-service-contract.md` in the project store). The loop is `map` (what is here), `search` (small passages; `--limit` 1-25, `--budget` 200-20000), `read` (one row, or `--part n` or `--part 3-5`), then follow `related` links. `graphs` and `new` list and make graphs, `set` fills a row's summary, group and links, `group` writes a group's one line, and `add` uploads.

With `LILAC_API_TOKEN` set, `lilac graph map|search|read|set|graphs|new|group` run on the platform. Without it, `map`, `search` and `read` are aliases of the clone's `tags`, `query` and `show`, so one guide works either way, and a platform-only verb says to set the token.

`add <file|folder|link>... [--group g]` uploads. A file becomes one row known by its path (`notes/a.md`, the folder's name first), so adding again changes nothing and a changed file updates its row. It lists the graph's files once (`GET /v1/graphs/:name/files`) and sends only the paths whose sha256 differs. A folder is walked minus hidden files, `node_modules`, and what its `.gitignore` lists (`files.ts`); with `--group`, a subfolder is a subgroup. A Markdown link or `[[wikilink]]` from one added file to another becomes a `related` link. A web link becomes a row. Output lists only what changed. Locally, `lilac graph add <path>` refuses a file and says where files go, since a clone's row needs a link.

Every verb takes `--json`, never prompts, never takes the token as a flag and never prints it, and each error says what to do next. `new`, `set` and `group` take `--dry-run`. Groups are tags: a token may place only the rows it added, and for any other row `set --group` is a suggestion. `service/fake-service.test-helper.ts` fakes the platform for tests (`@lilac/core/fake-graph-service`).

In the app, the Knowledge window takes files too. Dropping files on a synced graph (or "Add files…" in its menu) calls `graphs/addFiles`: each file goes up as a row known by its name, unchanged ones are skipped by hash, and the clone pulls so the rows appear. A row that is a file has `original: {path, type, bytes}` in its frontmatter, and its strip offers "Open file", which downloads it (`graphs/original`) to `.cache/originals/<id>/` and shows it in the viewer. "Give to an agent" shows the block to paste (`service/handoff.ts`). "Make a token" (`graphs/makeToken`) has the app login ask the platform for a token limited to that one graph (`POST /v1/api-tokens`; anything broader is refused) and puts it in the block. It is shown once, held only in the window, and never logged or saved.

## Layout

```text
<project>/.lilac/graphs/<name>/
  graph.toml        name, about, half_life_days, wikilinks, tag colors, suggested clusters, dismissed names
  items/<id>.md     the main list. These rows are the nodes
  artefacts/<id>.html  a row's own artefact: one HTML file with the user's highlights inside
  backlog/<id>.md   the inbox. Same row format
  archive/<id>.md   pruned rows. Kept, out of the graph
  .cache/           fetched page text (text/), OpenAlex reference lists (refs/) and downloaded PDFs (pdfs/), regenerated
  .gitignore        .cache/ and .sync.json, which are regenerated or local
```

The folder a row sits in is its list. Promote, archive and restore are file moves. One file per row means two writers never share a file, so a hook and a person can add rows at once.

## Where it lives

A project keeps the **working clone** of a graph in `.lilac/graphs/<name>/`. The platform database is the source of truth, and the clone is a local copy of it that humans and agents edit. The project tree hides it like the rest of `.lilac/`.

Git ignores the clone. Lilac checks out a branch per question, so a tracked clone would flip to stale rows and then push them. `init` adds `graphs/` to `<project>/.lilac/.gitignore`, which `LILAC_GITIGNORE` in `core/src/research/git.ts` also lists. The clone's own `.sync.json` holds its state against the database (see Sync), and it stays out of git too.

The shared **library** is the graph named `library`. It is made when the first paper is added through the literature tools (see `core/src/literature/`), and it holds every paper `add_source` caches. Once it exists, a command with no `--graph` and no graph in the working directory finds two graphs, so pass `--graph`.

`init <name> --dir <path>` creates a graph anywhere else, and `--graph <path>` opens one. A clone made with `--dir` is not ignored: versioning it is up to you. A command run inside a graph folder finds that graph without a flag.


## A row

The file name is the id, a slug of the title (a number is added on a clash). The frontmatter is the table columns. The text under it is split into three parts, each with one owner.

```markdown
---
title: "Sorting: A Controlled Study"
kind: paper
links:
  - https://arxiv.org/abs/1706.03762
added: 2026-11-24
read: false
tags: [methods]
suggested_tags: [evaluation]
entities: []
interfaces: []
cites: []
related: []
authors: [Ada Lovelace]
meta:
  openalex: W0000000000
  topic: Sorting and Searching
  field: Computer Science
from: me
---

My own notes and comments: the text before the first heading.

## Overview

A short summary an agent wrote.

## Abstract

...
```

| Part | Owner | Where | Item field |
| --- | --- | --- | --- |
| Notes | the user | text before the first heading | `note` |
| Abstract | the fetcher, or an agent with the paper's real abstract | the `## Abstract` section of the body, last (where the platform appends it) | `abstract` |
| Overview | an agent, only when there is no abstract | the `## Overview` section of the body, first | `overview` |
| Everything else | the fetcher | the rest of the body, kept byte for byte | `body` (it includes both sections) |

Sections rather than frontmatter fields keep prose out of YAML, so Obsidian shows them as headings and a Notion mirror maps `note` and `overview` to two text columns. Setting an abstract or an overview rewrites only that section (`set --abstract`, `set --overview`, or the same fields in `upsert`). An empty value removes it. A section runs to the next heading of level 1 or 2, the rule the platform reads. The site shows the abstract first and labels the overview "AI-generated", so an agent stores the paper's real abstract whenever one exists and writes an overview only without one.

### Tags

Tags come in two groups, and the user owns the line between them.

- `tags` are the user's. The first one sets the color and lane, and `list --tag` and `show <tag>` read only these.
- `suggested_tags` are an agent's proposals. They never count as tags.
- `lilac graph tag confirm <tag> [<id>...]` moves the suggestion into `tags`. With no ids it acts on every row that has the tag suggested.
- `tag suggest <tag> <id>...` adds a proposal (a tag already confirmed is skipped), and `tag dismiss <tag> [<id>...]` drops it.
- `set --tag +t` also clears `t` from the suggestions.

`meta` is for agents and fetchers, not a table column. `add` fills `openalex` (the work's id), `topic` and `field` from OpenAlex's `primary_topic`, and `set --meta k=v` adds any other key (`--meta=-k` removes one). Values are strings, numbers or lists of strings.

`types.ts` has the exact `Item` type. Rules the code keeps:

- The `yaml` package reads and writes the frontmatter, so a title like `A: B` is quoted correctly.
- A write changes only the columns it names. Unknown keys, comments and the body stay as they were, so Obsidian and hand edits survive.
- `cites` and `related` may be written as `[[id]]`. The reader takes both. `wikilinks = true` in `graph.toml` makes the writer emit them.

### Suggested clusters and colors

`tag suggest <tag> <id>... --reason "<why>"` also writes the cluster to `graph.toml`. The reason names its evidence: shared entities or interfaces, citation neighbors, or the same OpenAlex topic. One call is one cluster.

```toml
[tags.methods]        # confirmed: the user's
color = "#3d7bff"
about = ""

[suggested.evaluation] # proposed by an agent
reason = "3 rows share the entity X"
by = "claude"
```

- `tag confirm <tag> [<id>...] [--as <name>]` moves the suggestion into `tags` on those rows and into `[tags.<name>]`, and drops it from `[suggested]` once no row still suggests it.
- `tag dismiss <tag> [<id>...]` drops it and records the name in `dismissed`. `tag suggest` then refuses the name unless `--force` is given.
- A tag gets the next color of a fixed palette the first time it enters any row's `tags`, and the store writes it to `[tags]`. The user may edit it there.
- `tags` lists confirmed tags with counts, then suggestions with count and reason.

`about` in `graph.toml` is one line (at most 160 characters) saying what the graph means, such as `about = "Papers on damped oscillators"`. `graphs/list` returns it with each graph's name, row counts, newest row date and `timeline` (rows added per span, for the gallery's picture), and `graphs/about` sets or clears it. `graphs/create` makes an empty graph, the project's or a personal one. An agent reads it in `list_graphs` and in the tasks block of a task the graph is handed to.

The store rewrites `graph.toml` with a TOML library, so keys it does not know survive but comments in the file do not.

## Artefacts

A row may hold one **artefact**: `artefacts/<id>.html`, an ordinary HTML file in the [artefact format](../../../docs/artefact-format.md). The user reads it in the app and highlights and comments on it, and each mark is saved inside the file. The file is the whole record, so an agent reads the marks with `cat` or `rg '"kind":"highlight"' artefacts/<id>.html`, and the commands below read them for it. The store reads a row's highlights from the file when it opens the graph (`Item.artefact` is the path, `Item.highlights` the marks). Both are derived: neither is a column, and a row file never holds a mark.

The Knowledge window opens it: a row with an artefact has a Read button (with its highlight count) in the detail strip, which shows the file in the same viewer as a project artefact, with the same tools. It goes through `artefacts/read` and `artefacts/write` like any project artefact, so a mark the user makes is saved into the clone's file, and a change from outside (an agent, a sync) re-reads the open file. A graph artefact may be up to 50 MB; the 2 MB limit is for notes and views an agent writes.

`attach [<id>] <file.html>` puts an HTML file on a row. With an id it replaces that row's artefact and keeps the marks already on it (`mergeMarks`), so a new conversion of a paper keeps the user's highlights. Without an id it makes a new row of `kind: artefact`, titled from the file's metadata, whose only link is `lilac:artefact/<id>` (the id in the file's own metadata block, else `a-` and six hex digits of its content hash). Every row needs a link, because a row's identity comes from its links, so attaching the same file again is a no-op. Adding a project artefact to the graph copies it: the project file keeps changing, and the copy is what gets edited. An artefact is at most 50 MB, as on the platform.

`show` prints the artefact's path and every highlight with its comment. `query` also searches the highlights and comments, at the weight of the user's notes, and prints up to three of them per hit, commented ones first. Text boxes and pen strokes are marks on the page, not on text, so neither reads them.

## Metadata

`add` fetches what a link can tell: title, authors, `published` (a date, else a year), a `## Abstract` section and the `meta` keys. A service that fails is skipped and named in the output (`skipped openalex: ...`); the row is still written, with the link as its title.

| Link | Source |
| --- | --- |
| `arxiv.org/abs/<id>` | arXiv for the paper, then OpenAlex for the same work by DOI `10.48550/arXiv.<id>` |
| DOI or `openalex:<id>` | OpenAlex |
| `zotero:<key>` | Zotero's local API |
| `bibtex:<key>` | a row of the library with that `meta.ref` |
| anything else | the page's `og:title` or `<title>` and its description |

OpenAlex sends `OPENALEX_API_KEY` when the variable is set and works without one in a small shared daily budget. The key is never printed: errors name the host and status only.

## Citation edges

`cites` is directed and runs newer to older. `link` finds it with two finders and unions their answers. Neither needs a model.

- **OpenAlex.** The row's `referenced_works` (cached under `.cache/refs/`, which `add` fills for free), matched on each other row's `meta.openalex`. A row with no OpenAlex id (added by the literature tools, or pulled from the platform) is looked up by its DOI or arXiv id, and the id is kept in `meta.openalex`. This is the one source for any field, and it needs the work to be in OpenAlex.
- **Page text.** The row's page, with the `.cache/text/` copy first: arXiv's HTML for an arXiv paper, else the row's first link. It makes an edge when the page names another row by arXiv id, DOI, repo path, or the first 60 characters of a title of 20 or more. A match on a newer row is ignored. This is the only source for posts, repos and very new preprints.

`link [<id>...] [--all] [--force]` scans each named row once and stamps it `linked`. It also checks the rows already linked for the scanned one, so an older paper added later still gets the edges from newer rows. A removed edge stays removed: only `--force` scans a row again. `promote` scans the row it moves into `items/`. A row is not stamped when every finder failed (say, offline), so the next `link` retries it. One OpenAlex failure, such as a rate limit, skips OpenAlex for the rest of the run.

When the project opens, the core also scans every paper that was never linked (`linked` unset), after the sync has pulled the platform's rows. This backfills a graph from before linking existed, reaches literature hosts only, and is safe to run again: a scanned row is stamped, and a row that could not be checked is simply tried next time. `lilac graph link --all` does the same by hand.

`link` prints each row's count by finder, then `N rows scanned, M edges: openalex only a, text only b, both c`, then the rows that had no page text and no OpenAlex record.

## The built graph

`buildGraph(config, rows)` in `build.ts` is a pure function that runs on every read. The nodes are the rows of `items/`. A pair of rows gets one edge, of its strongest kind. `cites` (as written, plus the platform's `auto_cites`, links it found by itself, read-only here and never rewritten) wins. Next `interface`, for rows that share an interface (the `interfaces` column, plus the digest's `- interface:` fact split on commas, semicolons and "and"). Last `related`, shown as similar topic (written by hand or an agent, plus `auto_related`), only for a pair nothing stronger joins. A shared entity is not a kind. A cites or interface edge carries the `concepts` and `interfaces` the pair shares, and those names can label the line. A shared entity name does not make an edge on its own. A name more than six rows share links nothing. Edges are `{kind, from, to, auto?, concepts?, interfaces?}`; `from` is the citing row for `cites`, else the smaller id. `same-as` and `contradicts` (the site's model comparisons) have no data here. The frontier is every row nothing in the graph cites, newest `published` first. `export` prints this value as JSON, with bodies cut.

## Query

`query "<question>" [--budget n] [--tag t]` gives an agent the rows that answer a question. It is lexical and local: no embeddings, no model call, no network. `queryGraph(config, rows, question, options)` in `query.ts` is pure and ranks in four steps.

1. **BM25.** Every row of `items/` is scored against the question's words (BM25F, a weighted form of BM25). Title, tags and entities weigh 3, note and overview 2, the rest of the body 1. Words are crudely stemmed (a trailing `s`, `es`, `ed`, `ing` or `e` is dropped), so "agents" finds "agent" and "coding" finds "code".
2. **Time.** The score is multiplied by `0.5 ^ (age in days / half_life_days)`, never below 0.25, using `published` and else `added`. A frontier row gets 1.5 times.
3. **Neighbors.** The top five hits pull in their one-hop neighbors (any edge kind) at half the hit's score, labelled `via: <id> (neighbor)`.
4. **Budget.** Rows print best first until `--budget` tokens (default 2000, characters divided by 4) are spent. A row shows its id, read mark, date, tags, title, note, overview (each cut at 400 characters), file path and edges.

`--tag` keeps only rows with every named confirmed tag, neighbors included. Backlog and archive rows are never searched. `--json` prints `{ id, score, via, text }` for each hit. The agent skill that teaches this order of reads is `core/skills/graph/SKILL.md`.

## Identity

`canonicalRef(url)` in `refs.ts` maps a link to one key: `arxiv:1706.03762`, `doi:10.1/x`, `github:owner/repo`, `x:<status id>`, `youtube:<id>`, `zotero:<key>`, `lilac:artefact/<id>` or `url:<host><path>`. It drops `www.`, the arXiv version, tracking parameters, the fragment and a trailing slash. Two rows are the same item when any key matches, in any list. `add` and `upsert` return the existing row instead of writing a second one.

## Files

| File | Does |
| --- | --- |
| `types.ts` | `List`, `Item`, `Edge`, `GraphConfig`, `GraphFile` |
| `refs.ts` | `canonicalRef`, `kindOf` |
| `store.ts` | `initGraph`, `resolveGraph`, `openGraph` with `list`, `get`, `find`, `resolve`, `add`, `update`, `move`, `upsert`, `editConfig` |
| `metadata.ts` | `fetchMetadata`: a link to title, authors, date, abstract and `meta` |
| `link.ts` | the two finders and `linkItem` |
| `build.ts` | `buildGraph` |
| `query.ts` | `queryGraph`: question to ranked rows |
| `layout.ts` | `layoutTimeline`: a built graph to node positions, lanes and edge paths, for the app's timeline |
| `clones.ts` | `openGraphs`: the project's clones for the app (list, read, edit a row, move, sync, change events) |
| `sync.ts` | `planPull`, `planPush`, `rowHash`, and `cloneGraph`, `pullGraph`, `pushGraph`, `pdfOfRow` against the control plane |
| `files.ts` | the files of rows in sync: `planArtefactPull`, `pullArtefacts` (with the marks merge), `pushArtefacts`, `openPdf`, `uploadPdf` |
| `command.ts` | the command table and `runGraphCommand` |
| `service/` | the platform verbs for an API token (`commands.ts`), what `add` uploads (`files.ts`), and a fake platform for tests |
| `graph.test.ts`, `edges.test.ts`, `query.test.ts`, `sync.test.ts`, `files.test.ts`, `layout.test.ts`, `clones.test.ts`, `artefacts.test.ts` | unit tests. `edges.test.ts` runs offline on `fixtures/`, `sync.test.ts` and `files.test.ts` against a fake server (`fake-graphs.test-helper.ts`) |
| `fixtures/` | a 14-row clone: see `fixtures/README.md` |

`store.ts` is the only code that touches row files. The folder imports nothing from the orchestrator or the agents (only the literature backends and the page-to-text helper in `context/links/page.ts`), and only `sync.ts` and `files.ts` reach the control-plane client, so the command runs without the core process.

## The timeline

The app's Knowledge window (Experimental) draws the graph with `layoutTimeline(graph)` in `layout.ts`, a pure function, so the same graph gives the same picture. x is the rank of the row's date (rows with the same date share a column and stack), y is the lane of its first confirmed tag, and untagged rows share the last lane. A filled node is read, a hollow one is not, a white ring marks the frontier, and a node takes its lane's tag color. Every kind of edge is drawn: a citation is a plain line with an arrowhead at the cited row, a shared interface is yellow, and a similar topic is faint and dotted. Chips under the picture hide or show each kind. A similar topic starts hidden when a stronger link exists. Picking a row labels its links with the shared names, or with the kind when there are none. The network view is the same drawing without lanes. Stronger kinds pull harder there, so a citation cluster sits tighter than a similar topic. A name shared by more than six rows makes no edge, so a shared name never links every row at once.

`clones.ts` is the core's side of that window. `graphs/list`, `graphs/read`, `graphs/about` (the line about a graph), `graphs/create`, `graphs/update` (the read mark, `cites` and `related` only), `graphs/move`, `graphs/detach` (delete a row's artefact file), `graphs/pdf` (the row's PDF as a project path, downloaded when needed) and `graphs/sync` are requests, and a watcher pushes `graphs/changed` when a row file or `graph.toml` changes, so a terminal edit redraws the window. While you are signed in, the core pulls and pushes each clone that has synced before when the project opens, and five seconds after its last change. A clone that never pushed is left alone: the first `push` stays yours.

## Agent tools

An agent reads its graphs through `map_graph`, `query_graph` and `read_graph_row` (`mcp.ts`), which the `lilac` MCP server lists only for an agent that has a graph. They call `graphs/assigned`, `graphs/map`, `graphs/query` and `graphs/row` (`rpc.ts`). Each names the caller, and `openAssignedGraph` refuses a graph outside the caller's profile and open tasks, listing the graphs it may use. `renderGraphMap` (`map.ts`) is the map: a pure function that lists rows by group (first tag), newest first, with their links and a `*frontier` mark, and folds older rows into a count at the token budget. `add_to_graph` and `annotate_graph_row` write through `graphs/add` and `graphs/annotate`, which run the CLI's own `add`, `set` and `tag suggest` with fixed flags, so there is one add flow and one ownership rule: an agent adds entities, interfaces and related rows (never removes), stores an abstract or overview, and only suggests a tag. It can never pass `--note`, `--tag`, `--read`, `--force` or touch a mark. A new row records the agent in `from`.

`show_graph` posts a graph view in the chat (`graphs/show`): the line carries `graph: {name, rows}`, and the chat paints a small timeline card in the agent's color with those rows ringed and named, the rest dimmed (`web/src/graph/ChatGraph.tsx`, drawn by the same `TimelineDrawing` as the Knowledge window). A click opens the Knowledge window on those rows, with a chip to show all.

## Commands

`--graph <dir|name>` picks the graph: a folder, or a name under `.lilac/graphs/`. Without it, the command uses the graph the working directory is inside, or the project's only graph in `.lilac/graphs/`, or fails and lists the candidates. Exit codes are 0 success, 1 error, 2 bad usage, 3 ambiguous id, 4 not found. An id may be a prefix that only one row has.

| Command | Does |
| --- | --- |
| `init <name> [--dir <path>]` | create `.lilac/graphs/<name>/` (or `--dir`) with `graph.toml`, the three lists and `.gitignore` |
| `add <url>... [--backlog] [--tag t] [--entity e] [--interface i] [--relate id] [--note s] [--title s] [--from who]` | fetch the link's metadata and write a row. A known link prints `<id> (<list>), already here` and asks nobody |
| `attach [<id>] <file.html> [--backlog] [--tag t] [--note s] [--from who]` | put an HTML artefact on a row, or make a new `kind: artefact` row from it. See Artefacts |
| `list [--list l] [--tag t] [--unread] [--json]` | the table, newest first |
| `show <id\|tag\|entity> [--json]` | one row, or the rows of a tag or entity |
| `set <id> [--read] [--unread] [--tag +t,-t] [--entity +e,-e] [--interface +i,-i] [--cite +id,-id] [--relate +id,-id] [--meta k=v] [--note s] [--abstract s] [--overview s]` | edit a row. Write a removal as `--tag=-t`. `--note` is the user's notes, `--abstract` the paper's real abstract, `--overview` the agent's summary for a row without one |
| `tag suggest <tag> <id>... [--reason s] [--from who] [--force]`, `tag confirm <tag> [<id>...] [--as name]`, `tag dismiss <tag> [<id>...]` | move a tag between `suggested_tags` and `tags`, and keep `graph.toml` in step |
| `promote`, `archive`, `restore <id>...` | move rows between lists. `promote` also runs the citation scan for the row |
| `link [<id>...] [--all] [--force]` | find citations and write `cites` |
| `frontier`, `tags`, `entities`, `interfaces` `[--json]` | the frontier, tags with suggestions, and entity or interface names with counts |
| `query "<question>" [--budget n] [--tag t] [--json]` | ranked rows with their edges, within a token budget. See Query |
| `export [--json] [-o file]` | the built graph as JSON |
| `upsert --json <file\|->` | create or update rows from a JSON object or array. The entry point for adapters |
| `clone <name> [--dir <path>] [--server <url>]` | make a clone of a graph the database has |
| `pull`, `push [--graph g] [--server <url>]` | bring the clone up to date, or send its changes. Artefact files go with their rows |
| `detach <id> [--graph g]` | delete the row's artefact file. The row and its PDF stay, and the next `push` removes the artefact from the database. See Files |
| `pdf <id> [<file.pdf>] [--graph g] [--server <url>]` | print the path of the row's PDF in `.cache/pdfs/`, downloading it if the database has a newer one. With a file, upload it to the row instead. See Files |

The title is `--title`, else the fetched one, else the link.

## Sync

The database holds each user's graphs. `clone`, `pull` and `push` use the account from `lilac login` (or `LILAC_TOKEN_FILE`), and without one they print how to sign in and exit 1. The token is never printed. Every other command stays offline.

`.sync.json` in the clone records the server, the graph rev of the last pull, and one hash per row and for `graph.toml` as the database had them. It also holds, per row with an artefact, the file's hash and marks as the database had them, and per PDF its hash. A hash covers the list as well as the text, since moving a row changes no text. A row differs from the database when its hash moved.

| Row | Pull | Push |
| --- | --- | --- |
| Changed in the database only | replaces the file | |
| Changed here only | | sends it |
| Changed on both sides | the database wins, and the local text is kept in `.cache/conflicts/` | |
| New in the database, same link as a row never synced here | folds the local fields onto it with `upsert`, keeping both link sets | sends the result |
| New here | | sends it |
| File deleted here | restores it | |

`push` pulls first, then sends the rows that changed in batches of 200 with `baseRev`, then the artefact files that changed. On a 409 (`stale`, another writer pushed first) it pulls and tries once more, then gives up. `graph.toml` follows the row rule. A pull of a graph the database lacks exits 4, and the first `push` creates it. A clone belongs to one server and one graph name, and a command with another `--server` refuses.

### Files

A row's artefact and PDF are files the database keeps beside the row. The server notes each in the row's frontmatter (`artefact: {sha256, bytes}`, `pdf: {sha256, bytes, from}`), so a pull learns that a file moved from the row alone. A write must name the hash it read (`If-Match`, or `If-None-Match: *` for a first file), so two writers never overwrite each other. The artefacts follow the row rule with one difference, because a mark is small and worth keeping:

| Artefact | Pull | Push |
| --- | --- | --- |
| Changed in the database only, or no local file | replaces or adds the file | |
| Changed here only | | sends it, naming the version it built on |
| Changed on both sides | the database's text wins and the marks of both are merged onto it (`mergeMarks`, the database's edit wins a mark both edited). A text edit that is replaced is kept in `.cache/conflicts/` | sends the result |
| A file with no row here | | not sent: files belong to rows |
| Removed here (`detach`, or the file deleted by hand) | restored only if the database's file changed since | `DELETE`s it, naming the version removed; a 412 means it changed meanwhile, so the next pull restores it |
| Removed in the database (its row came back without the `artefact` column) | deletes the local file if it is unedited; an edited one stays and the next push sends it again | |

The common ancestor of that merge is the marks the database had at the last agreement, kept in `.sync.json`. If another writer replaces a file between a push's pull and its write, the write is a 412 (`changed`): the push pulls, which merges, and tries once more. After an upload the server has changed the row (it notes the file), so `push` pulls once more and the clone ends in step with the database.

A PDF is large and rarely changes, so a pull never fetches it. `pdf <id>` downloads it through a short-lived link into `.cache/pdfs/<id>.pdf`, once per version, and `pdf <id> <file.pdf>` uploads one. A PDF the database holds that this clone has not seen is refused with the same 412, so open it first. `detach <id>` deletes only the artefact file, never the row or its PDF.

## A person's review

A person reviews a row on the platform site, which writes `review` (`accepted` or `rejected`), `human_note`, `human_edited` (the AI texts they rewrote: `summary`, `digest`) and `ai_original` into the row's frontmatter. Agents read these and never write them. `show`, `query`, `map` and the service `read`, `search` and `map` print them. `query` and service `search` leave rejected rows out (`--include-rejected` ranks them last), `human_note` is searchable, and a `set` or `upsert` that would replace a human-edited overview or digest fails (the service answers `409 human_edited`, which `lilac-graph` explains). `agents.md` (`service/guide.ts`) and the graph skill tell agents to treat the verdict and note as authoritative.
