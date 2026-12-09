import { decode } from "../context/links/page.js";
import { arxivBackend } from "../literature/arxiv.js";
import type { HostGate, Http } from "../literature/http.js";
import { getWork, toPaper, type Work } from "../literature/openalex.js";
import { openSources } from "../literature/sources.js";
import type { Paper } from "../literature/types.js";
import { zoteroBackend } from "../literature/zotero.js";
import { canonicalRef } from "./refs.js";
import type { ItemDraft } from "./types.js";

/** What the graph reaches the network with: the literature door, a gate for other pages, the project for BibTeX. */
export type Services = { http: Http; gate: HostGate; project: string };

/** What fetching a link yields: the row fields, the OpenAlex reference list when there was one, and failures. */
export type Metadata = {
  fields: Pick<ItemDraft, "title" | "authors" | "published" | "body" | "meta">;
  refs?: string[]; // OpenAlex ids this work cites, ready for the reference cache
  skipped: Record<string, string>; // service name → why it was skipped
};

const openalexId = (url: string) => url.replace(/^https?:\/\/openalex\.org\//, "");

/** One `<meta name|property="...">` value of a page. */
function metaTag(html: string, name: string) {
  const tag = new RegExp(`<meta\\b[^>]*(?:name|property)=["']${name}["'][^>]*>`, "i").exec(html)?.[0];
  return tag && decode(/content=["']([^"']*)["']/i.exec(tag)?.[1] ?? "");
}

/** A page's title and description, for links no scholarly service knows (posts, videos, repos). */
function pageMetadata(html: string): Pick<Paper, "title" | "abstract"> {
  const title =
    metaTag(html, "og:title") || decode(/<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? "");
  const description = metaTag(html, "description") || metaTag(html, "og:description") || "";
  const flat = (text: string) => text.replace(/\s+/g, " ").trim();
  return { title: flat(title), abstract: flat(description) };
}

/**
 * Title, authors, date, abstract and OpenAlex facts for a link. An arXiv link asks arXiv, then OpenAlex by
 * the paper's DOI; a DOI or `openalex:` ref asks OpenAlex; `zotero:` and `bibtex:` read those; anything
 * else gives the page's title and description. A service that fails is skipped and named, never fatal.
 */
export async function fetchMetadata(link: string, { http, gate, project }: Services): Promise<Metadata> {
  const ref = canonicalRef(link);
  const colon = ref.indexOf(":");
  const [scheme, key] = [ref.slice(0, colon), ref.slice(colon + 1)];
  const skipped: Record<string, string> = {};
  const attempt = async <T>(service: string, run: () => Promise<T>): Promise<T | undefined> => {
    try {
      return await run();
    } catch (error) {
      skipped[service] = error instanceof Error ? error.message : String(error);
      return undefined;
    }
  };

  let paper: (Pick<Paper, "title" | "abstract"> & Partial<Paper>) | undefined;
  let work: Work | undefined;
  if (scheme === "arxiv") {
    paper = await attempt("arxiv", () => arxivBackend(http).get(key));
    work = await attempt("openalex", () => getWork(http, `10.48550/arXiv.${key}`));
  } else if (scheme === "doi" || scheme === "openalex") {
    work = await attempt("openalex", () => getWork(http, key));
  } else if (scheme === "zotero") {
    paper = await attempt("zotero", () => zoteroBackend(http).get(key));
  } else if (scheme === "bibtex") {
    paper = await attempt("bibtex", async () => {
      const source = (await (await openSources(project)).list()).find((entry) => entry.ref === ref);
      if (!source) throw new Error(`no ${ref} in the library`);
      return source;
    });
  } else {
    const page = await attempt("page", () => http.get(link, gate));
    paper = page && pageMetadata(page.body);
  }
  const found = paper ?? (work && toPaper(work)) ?? { title: "", abstract: "" };

  const topic = work?.primary_topic;
  const meta = {
    openalex: work ? openalexId(work.id) : undefined,
    topic: topic?.display_name,
    field: topic?.field?.display_name,
  };
  return {
    fields: {
      title: found.title || undefined,
      authors: found.authors?.length ? found.authors : undefined,
      published: found.date ?? (found.year ? String(found.year) : undefined),
      body: found.abstract ? `## Abstract\n\n${found.abstract}\n` : undefined,
      meta: Object.fromEntries(Object.entries(meta).filter(([, value]) => value)) as ItemDraft["meta"],
    },
    refs: work?.referenced_works?.map(openalexId),
    skipped,
  };
}
