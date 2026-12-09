import type { Http } from "./http.js";
import type { Backend, Paper } from "./types.js";

/** OpenAlex works API: https://docs.openalex.org/api-entities/works */
const API = "https://api.openalex.org/works";
const FIELDS = "id,doi,title,publication_year,authorships,primary_location,abstract_inverted_index";
// A single work also carries its reference list, date and topic, which a search result does not need.
const WORK_FIELDS = `${FIELDS},publication_date,referenced_works,primary_topic`;

export type Work = {
  id: string;
  doi?: string | null;
  title?: string | null;
  publication_year?: number | null;
  publication_date?: string | null;
  referenced_works?: string[];
  primary_topic?: { display_name?: string; field?: { display_name?: string } } | null;
  authorships?: Array<{ author?: { display_name?: string } }>;
  primary_location?: { source?: { display_name?: string } | null; landing_page_url?: string | null } | null;
  abstract_inverted_index?: Record<string, number[]> | null;
};

/** OpenAlex ships abstracts as word → positions. Put the words back in order. */
export function readAbstract(index: Work["abstract_inverted_index"]) {
  if (!index) return "";
  const words: string[] = [];
  for (const [word, positions] of Object.entries(index)) for (const at of positions) words[at] = word;
  return words.filter((word) => word !== undefined).join(" ");
}

export function toPaper(work: Work): Paper | undefined {
  if (!work.title) return undefined;
  const doi = work.doi?.replace(/^https?:\/\/doi\.org\//, "") ?? undefined;
  const id = work.id.replace(/^https?:\/\/openalex\.org\//, "");
  return {
    ref: `openalex:${id}`,
    title: work.title,
    authors: (work.authorships ?? []).flatMap((entry) =>
      entry.author?.display_name ? [entry.author.display_name] : [],
    ),
    year: work.publication_year ?? undefined,
    date: work.publication_date ?? undefined,
    venue: work.primary_location?.source?.display_name ?? undefined,
    url: doi ? `https://doi.org/${doi}` : (work.primary_location?.landing_page_url ?? work.id),
    doi,
    abstract: readAbstract(work.abstract_inverted_index),
  };
}

/** A key is optional; with one OpenAlex lifts the anonymous limits. */
const authOf = (apiKey?: string) => (apiKey ? `&api_key=${encodeURIComponent(apiKey)}` : "");

/**
 * One work with everything the graph reads: its reference list (`referenced_works`), publication date
 * and primary topic. `key` is an OpenAlex id (`W123`) or a DOI (`10.x/y`).
 */
export async function getWork(http: Http, key: string, apiKey = process.env.OPENALEX_API_KEY): Promise<Work> {
  const id = key.startsWith("10.") ? `doi:${key}` : key;
  return (await http.json(`${API}/${id}?select=${WORK_FIELDS}${authOf(apiKey)}`)) as Work;
}

export function openalexBackend(http: Http, apiKey = process.env.OPENALEX_API_KEY): Backend {
  const auth = authOf(apiKey);
  return {
    name: "openalex",
    async search(query, limit) {
      const data = (await http.json(
        `${API}?search=${encodeURIComponent(query)}&per-page=${limit}&select=${FIELDS}${auth}`,
      )) as { results?: Work[] };
      return (data.results ?? []).flatMap((work) => toPaper(work) ?? []);
    },
    async get(key) {
      const paper = toPaper(await getWork(http, key, apiKey));
      if (!paper) throw new Error(`OpenAlex has no titled work ${key}`);
      return paper;
    },
  };
}
