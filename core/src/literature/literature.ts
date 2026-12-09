import { linkItem } from "../graph/link.js";
import type { Graph } from "../graph/store.js";
import type { Item } from "../graph/types.js";
import { LITERATURE_HOSTS } from "../sandbox/network.js";
import { arxivBackend } from "./arxiv.js";
import { parseBibtex } from "./bibtex.js";
import { Http } from "./http.js";
import { openalexBackend } from "./openalex.js";
import { openSources } from "./sources.js";
import type { Backend, Hit } from "./types.js";
import { zoteroBackend } from "./zotero.js";

/**
 * Literature for one project: search the backends, cache what is chosen, import BibTeX.
 * Everything cached comes from a backend or a `.bib` file, never from the agent's own words.
 */
export async function openLiterature(root: string, http = new Http()) {
  const sources = await openSources(root);
  const backends: Record<string, Backend> = {
    arxiv: arxivBackend(http),
    openalex: openalexBackend(http),
    zotero: zoteroBackend(http),
  };

  // A paper that joins a graph is linked to the papers already there, from OpenAlex's reference lists and
  // arXiv's reference page. Only literature hosts are reached, and a failure never undoes the add.
  const onAdded = (graph: Graph, item: Item) =>
    linkItem(graph, item, {
      http,
      gate: (host) => LITERATURE_HOSTS.includes(host),
      project: root,
    }).then(
      () => undefined,
      () => undefined,
    );

  return {
    sources,
    backendNames: Object.keys(backends),

    /** Search every backend (or just `only`). One that fails is skipped, so a closed Zotero costs nothing. */
    async search(query: string, only?: string, limit = 5) {
      if (only && !backends[only])
        throw new Error(`Unknown backend ${only}. Use ${Object.keys(backends).join(", ")}.`);
      const names = only ? [only] : Object.keys(backends);
      const cached = await sources.list();
      const skipped: Record<string, string> = {};
      const results: Hit[] = [];
      await Promise.all(
        names.map(async (name) => {
          try {
            for (const paper of await (backends[name] as Backend).search(query, limit)) {
              results.push({
                ref: paper.ref,
                title: paper.title,
                authors: paper.authors.slice(0, 4),
                year: paper.year,
                venue: paper.venue,
                abstract: paper.abstract.slice(0, 240),
                cached: cached.find((source) => source.ref === paper.ref)?.id,
              });
            }
          } catch (error) {
            skipped[name] =
              name === "zotero"
                ? "Zotero is not reachable. Open Zotero and enable its local API to search it."
                : error instanceof Error
                  ? error.message
                  : String(error);
          }
        }),
      );
      return { results, skipped };
    },

    /** Fetch a paper by ref (`arxiv:2301.00001`, `openalex:W123`, `zotero:KEY`, `doi:10.x/y`) and add it to `graph` (the library). */
    async add(ref: string, graph?: string) {
      const [kind = "", ...rest] = ref.split(":");
      const key = rest.join(":");
      const backend = backends[kind === "doi" ? "openalex" : kind];
      if (!backend || !key) {
        throw new Error(`Bad ref ${ref}. Use arxiv:<id>, openalex:<id>, zotero:<key>, or doi:<doi>.`);
      }
      return sources.add(await backend.get(key), { graph, onAdded });
    },

    /** Add every entry of a BibTeX file to `graph` (the library). */
    async importBibtex(text: string, graph?: string) {
      const papers = parseBibtex(text);
      if (papers.length === 0) throw new Error("No BibTeX entries found");
      const added = [];
      for (const paper of papers) added.push(await sources.add(paper, { graph, onAdded }));
      return added;
    },
  };
}

export type Literature = Awaited<ReturnType<typeof openLiterature>>;
