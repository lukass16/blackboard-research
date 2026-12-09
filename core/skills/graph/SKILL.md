---
name: graph
description: How to use the user's reading graph with `lilac graph`. Use when the user asks what they have read or saved, wants an answer grounded in their reading, wants links added or organised, or wants to know the newest work in an area, before running any `lilac graph` command or touching a file under .lilac/graphs/.
license: Apache-2.0
metadata:
  author: lilac
---

# Reading graph

A **graph** is a folder of Markdown rows, one per thing the user reads: a paper, post, video, repo,
anything with a link. It works in any field. It lives at `.lilac/graphs/<name>/` and needs only the
`lilac` command: no login, no network, and no other lilac setup. The rows in `items/` are the nodes. The
inbox is `backlog/`, and `archive/` holds pruned rows. Run commands from the project folder.

An **edge** is derived from rows, never stored. A pair of rows gets one line, of its strongest kind:
`cites` (newer row to older row), then **same interface** (both rows list an interface), then **similar
topic** (`related`, a judgment someone made, the weakest). A cites line also carries the interfaces and
entity names the pair shares. A shared entity name does not make its own line. A name more than six rows
share (PyTorch, Transformer) links nothing, so write names that say something specific. The **frontier** is
every row no other row cites, newest first. It is where the work is moving.

## Who owns what

A row's parts have one owner each. Write only your own.

| Part | Owner | You may |
| --- | --- | --- |
| The text before the first heading (`note`) | the user | read it. Never change it |
| `tags` | the user | read them. Never write them (see below) |
| `## Abstract` | an agent, then the fetcher | write the paper's real abstract when it is available: `set <id> --abstract "..."` |
| `## Overview` | an agent | write it only when the row has no abstract: `set <id> --overview "..."` |
| `entities`, `interfaces`, `related`, `meta` | agents | write them: `set <id> --entity A,B --interface X,Y --relate <id>` |
| `suggested_tags` | agents | propose them: `tag suggest` |
| `cites` | the scan | let `link` write it. The user may remove an edge, and it stays removed |
| title, authors, dates | the fetcher | read only |

Change rows with commands, not by editing files. The commands keep each part with its owner and keep
the other columns as they were.

## Read first, in this order

1. `lilac graph tags`. The user's groups, each with a line about it, then any suggestions. This is the
   overview of the graph. Read it before anything else.
2. `lilac graph query "<the question>"`. Ranked rows with their note, overview, file path and edges, in
   about 2000 tokens. It is lexical, so use the words a row would use. Narrow with `--tag <tag>`, widen
   with `--budget <tokens>`. A line `via: <id> (neighbor)` marks a row reached through an edge, not a word.
3. `lilac graph frontier`. The newest work nothing builds on yet. Use it to stay current, not only to
   look back.
4. `lilac graph show <id>` for one row in full, with its abstract and overview. If the row has an
   `artefact:` line, it also lists the user's highlights and comments (see below).

`list`, `show`, `frontier`, `tags`, `entities`, `interfaces` and `query` all take `--json`.

## A person's review

A person may review a row on the site. The row then has `review: accepted` or `review: rejected`, a
`human_note`, and `human_edited`, the AI texts a person rewrote (`summary` is the overview, or `digest`).
`show`, `query` and `map` print them. **They are authoritative, and you never write them.**

- Prefer `accepted` rows. Read `human_note` as the person's own take, and cite it beside your answer.
- `query` leaves out `rejected` rows. `query --include-rejected` shows them last. Do not rely on one.
- Never change a field listed in `human_edited`. `set` refuses a different overview or digest for it.
  Do not edit `review`, `human_note`, `human_edited` or `ai_original` in a row file.

## The user's highlights

A row may have an artefact, `artefacts/<id>.html` in the graph folder: the paper (or the user's own page)
as one HTML file. The user highlights and comments on it, and the marks are inside the file. **Treat them as
key context: they say what mattered to the user.** `show` and `query` print them. To read them all:

```sh
rg '"kind":"highlight"' .lilac/graphs/<name>/artefacts/<id>.html
```

Each line is one highlight with its `quote`, the words around it, and the user's `comment` if there is one.
Read a comment as the user's note on that quote. Rules:

- **Never write a mark.** Do not edit the `lilac-annotations` block in an artefact: not to add, change,
  remove or fix a highlight. `by` is always a person. An item with `state`, `proposedBy`, `reason` or `cite`
  is reserved for later; leave it as it is. Only the app writes marks.
- You may rewrite an artefact's body; every mark finds its place again by its quote. Keep the block as it is.
- `lilac graph attach [<id>] <file.html>` puts an HTML file on a row, or makes a new row for it. It keeps the
  marks already on the row.

## Adding a paper links it

Every new paper must arrive connected. `add` and `upsert` already write `cites` (the `link` scan; `--no-link`
skips it). You supply the judgments, in the same turn, then push:

```sh
lilac graph add <url> --entity "A,B" --interface "X,Y" --relate <id> && lilac graph push
```

`--entity`: the methods, datasets and concepts it names (reuse names from `lilac graph entities`).
`--interface`: the APIs, file formats and protocols it exposes or uses (reuse names from `lilac graph interfaces`).
`--relate`: existing rows it builds on or competes with (find them with `query`). The output's `missing` line
says what is still empty. The site also links by embeddings on push; your explicit links are the better layer.

## Write what you learn

After you read a row, leave it better for the next agent.

- **Abstract first.** Always store the paper's real abstract under `## Abstract` when one is available: from
  the OpenAlex, arXiv or Semantic Scholar metadata, copied as published, never reworded. `show <id>` says
  whether the row already has one. `lilac graph set <id> --abstract "<text>"` writes it (or `upsert` with an
  `abstract` field), and the site shows it first.
- **Overview.** Write it only when the row has no abstract and none can be found (a post, a talk, a repo).
  Two or three high-level, very clear sentences with no jargon: what it claims and why it matters. Keep it
  neutral and short. The site labels it "AI-generated", so never present it as the author's words. Once an
  abstract exists the overview is not needed: leave it out, or remove it with `set <id> --overview ""`.
- **Entities.** The named things it is about: methods, datasets, models, organisations, places. Run
  `lilac graph entities` first and reuse a name that exists, spelled the same. A shared name does not draw
  a line. It can label a citation. The names stay on the row.
- **Interfaces.** The APIs, file formats and protocols the work exposes or uses: `MCP`, `Gym API`, `LeRobot
  dataset`. Not a model or a method (those are entities). Run `lilac graph interfaces` first and reuse a name
  that exists, spelled the same: two rows that name one interface are linked as "same interface". Leave it
  empty when the work has none; a guess links unrelated rows.
- **Related.** `set <id> --relate <other>` when you judge two rows belong together and no citation or shared
  interface says so. It is the weakest link and only draws where a citation or interface does not already
  join the pair. A shared entity does not block it.
- **New links.** `lilac graph add <url> --backlog --from <your name> --note "<why>"`. A known link is a
  no-op, so it is safe to rerun. The user promotes a backlog row when they want it in the graph.
- **Clusters.** When several rows belong together, run `lilac graph tags` and look for a name to reuse, then
  `lilac graph tag suggest <tag> <id>... --reason "<evidence>"`. One call is one cluster. The reason names
  the evidence: entities or interfaces the rows share, rows that cite each other, or the same topic in `meta`. A reason
  of "seems related" is not evidence.

## Never write tags unless asked

`tags` are the user's. Do not run `set --tag`, `tag confirm` or `tag dismiss`, and do not put a name in
`tags` by hand, unless the user asks you to in this turn. A past request does not count. Suggest instead:
the user confirms a cluster when they agree with it. A dismissed name is not suggested again without
`--force`, so do not use `--force` on your own.

## Graphs on the Lilac service

A graph that lives on the service (reached with `npx -y lilac-graph`, not `lilac graph`) has digests. Run
`npx -y lilac-graph guide` first; it is the whole page.

- **Look cheaply.** `map` shows digest coverage, kinds and tables. `map --kind <kind>` lists a row a line, and `table tasks --columns tests` lists one table across all rows to pick from.
- **Trust the review.** `search` and `read` mark `[accepted]`/`[rejected]` and print the `Human note`. A person's text is authoritative; `set` and `digest` refuse to replace text marked `rewritten by a person`. `search --include-rejected` shows rejected hits.
- **Read small.** A search hit may be a row's digest card or one table entry. `read <row> --table tasks` or `--entry tasks/<name>` is far smaller than the text. `--part <n>` is the source.
- **Digest what you add.** Read a new row once, write its digest (`lilac-graph guide digest`), then place it with the `set` the reply suggests. `digest --missing` lists the rows that still need one.

## Other commands

- `link [<id>...] [--all]`: find citations for rows and write `cites` (`add` and `upsert` run it on new rows). It fetches pages, so it needs the network.
- `promote`, `archive`, `restore <id>...`: move rows between lists.
- `upsert --json <file|->`: create or update many rows from JSON. Use it to import a list.
- `attach [<id>] <file.html>`: put an artefact on a row. Without an id it makes a `kind: artefact` row.
- `detach <id>`: delete the row's artefact file (the row and its PDF stay). `push` removes it from the database too.
- `pdf <id> [<file.pdf>]`: the row's source PDF as a file in `.cache/pdfs/`, downloaded from the database when needed. With a file it uploads one.
- `init <name>` makes a graph. `--graph <name|folder>` picks one when a project has several.

Exit codes: 0 done, 1 error, 2 bad usage, 3 an id matches several rows, 4 not found. A message on a
non-zero exit says what to do. Report a failure as it is, and never write a row file to get around it.
