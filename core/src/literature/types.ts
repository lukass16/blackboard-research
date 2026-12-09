/** A paper as a backend describes it. The agent never supplies this: it comes from the API or the file. */
export type Paper = {
  /** Where to fetch it again: `arxiv:2301.00001`, `openalex:W123`, `zotero:ABCD1234`, `bibtex:key`. */
  ref: string;
  title: string;
  /** Display order, "Given Family". */
  authors: string[];
  year?: number;
  /** Full publication date `YYYY-MM-DD`, when the backend has one. */
  date?: string;
  venue?: string;
  url: string;
  doi?: string;
  arxiv?: string;
  abstract: string;
};

/** A paper kept in the project as a graph row. `id` is its citation key, what `{cite}` and `references.bib` use. */
export type Source = Paper & {
  id: string;
  /** Date it was fetched, `YYYY-MM-DD`. */
  accessed: string;
  /** sha256 of the title and abstract as fetched, so a later change is visible. */
  hash: string;
};

/** A search backend. `get` fetches one paper by the part of its ref after the colon. */
export type Backend = {
  name: string;
  search(query: string, limit: number): Promise<Paper[]>;
  get(key: string): Promise<Paper>;
};

/** What a search hands the agent: enough to pick a paper, and the ref to add it with. */
export type Hit = Pick<Paper, "ref" | "title" | "authors" | "year" | "venue"> & {
  abstract: string;
  /** Source id if this paper is already cached. */
  cached?: string;
};

/** A source as read back from its graph row: `file` is the row's path in the project, for an agent that wants to read it. */
export type SourceRow = Source & { file: string };
