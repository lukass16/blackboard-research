# Literature

Agents find papers through lilac tools, not raw web search. Every paper they use is a graph row first, and a note may cite only what a row has. That is what stops an invented reference.

## Sources

A **source** is one paper, kept as a row of a [graph](../graph/README.md): the shared `library` graph by default, or any other graph an agent was given. The row is a Markdown file in `.lilac/graphs/<graph>/items/`. Its title, authors, `published` date and `## Abstract` are the paper's own, and its links (the URL, `doi:`, `arxiv:` and the ref) are how the same paper is found again. A row's `meta` holds what the literature layer needs: `cite` (the citation key), `ref`, `hash`, `accessed`, `venue`, `doi` and `arxiv`, and `openalex` for an OpenAlex paper. PDFs are not stored in v1.

The `cite` key is `<family><year><word>` such as `yanagimoto2022temporal`. A paper is one row per graph. The same ref, DOI, arXiv id or address returns the row already there, and a paper another graph already holds keeps its key. `ref` says where it came from: `arxiv:2203.11909`, `openalex:W123`, `zotero:ABCD1234`, `bibtex:key`, or `link:<url>` for a linked web page. `hash` is the sha256 of the title and abstract as fetched, and `accessed` the date. The abstract section of a page starts its own headings at level 3, because a row's abstract ends at the next level 1 or 2 heading.

The metadata comes from the backend or the `.bib` file. The agent passes only a ref, never a title or an author. A row with no `cite` (one added by `lilac graph add`) is a plain graph row: it cannot be cited and is not listed.

**Which graphs.** An agent may use the graphs on its profile, the graphs handed to the open tasks it is on (see `core/src/tasks/`), and the `library` (`graphsFor`). `add_source` and `import_bibtex` take an optional `graph`, and a graph outside that reach is refused. `list_sources` and `cite` see only those graphs. A call that names no agent is the person's, and reaches every graph.

**The old cache.** Before papers were rows, they lived in `.lilac/sources/<id>.md`. The first time the library is opened in a project that has that folder, every file is added to it with its key, so a note written earlier still cites. The old files stay and nothing reads them again. The graph folder is not in git, so `references.bib` is the copy of the keyed papers that travels with the project.

## Backends

| Backend | Reach | Notes |
| --- | --- | --- |
| arXiv | `export.arxiv.org` | one request per 3 s |
| OpenAlex | `api.openalex.org` | optional `OPENALEX_API_KEY`. `getWork` also returns `referenced_works`, `publication_date` and `primary_topic`, which `core/src/graph/` reads for citation edges |
| Zotero | `localhost:23119`, read-only | the user enables the local API in Zotero. If it is not running it is skipped and `search_papers` says so |
| BibTeX | a `.bib` file in the project | the fallback for anything else, such as an export from Google Scholar |

No Google Scholar scraping. `http.ts` is the only door to the network: it refuses any host not in `LITERATURE_HOSTS` (`core/src/sandbox/network.ts`, the sandbox's single network list) and paces each host.

## Tools

Served by the `lilac` MCP server beside the research tools. Each call goes to the core, which makes the request and writes the files.

| Tool | Does |
| --- | --- |
| `search_papers` | search all backends (or one); returns refs, short abstracts, and `skipped` backends |
| `add_source` | fetch a ref, add it to the library (or `graph`) and link it to the papers already there; returns the id |
| `import_bibtex` | add every entry of a project `.bib` file to the library (or `graph`), each linked like `add_source` |
| `list_sources` | keys, titles, authors, of the graphs the caller may use |
| `cite` | check ids and return `{cite}\`id\``; an unknown id is refused |

## Links

A paper that is new to a graph is scanned for citations at once, the same scan as `lilac graph link` (see `core/src/graph/README.md`): the papers it cites, and the older rows that cite it. It reaches literature hosts only, and a failure (offline, a rate limit) never undoes the add: `lilac graph link --all` finds the edges later.

## Citations

Notes cite with the MyST role ``{cite}`id` `` (also `{cite:t}`, `{cite:p}`, and `{cite}`a,b``). A key that no row has is refused when the editor saves a note (`notes/write`) and when an agent records a finding (`questions/addFinding`). Fenced code is skipped. The editor shows `[Lovelace et al., 2021]`; hovering shows the title, authors, and year. An unknown id is struck through.

`references.bib` at the project root is rebuilt from the keyed rows of the project's graphs whenever a source is added. It feeds the later LaTeX export. Do not edit it by hand.

## Files

```text
literature/
  README.md      this page
  types.ts       Paper, Source, Backend, Hit
  hosts.ts       the hosts the tools may reach
  http.ts        fetch with host check, pacing, timeout
  arxiv.ts openalex.ts zotero.ts bibtex.ts   backends
  sources.ts     papers as graph rows, citation check, references.bib
  legacy.ts      the old `.lilac/sources` cache, read once
  literature.ts  search and add across backends
  mcp.ts         tool definitions for the agent
```
