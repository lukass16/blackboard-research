import type { Http } from "./http.js";
import type { Backend, Paper } from "./types.js";

/** Zotero's local API, read-only: https://www.zotero.org/support/dev/web_api/v3/local_api */

/** The user turns it on in Zotero's advanced settings. */
const ZOTERO_URL = "http://localhost:23119/api/users/0";

type Item = {
  key: string;
  data: {
    itemType: string;
    title?: string;
    creators?: Array<{ creatorType?: string; firstName?: string; lastName?: string; name?: string }>;
    abstractNote?: string;
    date?: string;
    DOI?: string;
    url?: string;
    publicationTitle?: string;
    proceedingsTitle?: string;
    bookTitle?: string;
  };
};

export function toPaper(item: Item): Paper | undefined {
  const { data } = item;
  if (!data.title || ["attachment", "note", "annotation"].includes(data.itemType)) return undefined;
  const authors = (data.creators ?? [])
    .filter((creator) => !creator.creatorType || creator.creatorType === "author")
    .map((creator) => creator.name ?? `${creator.firstName ?? ""} ${creator.lastName ?? ""}`.trim())
    .filter(Boolean);
  return {
    ref: `zotero:${item.key}`,
    title: data.title,
    authors,
    year: Number(/\d{4}/.exec(data.date ?? "")?.[0]) || undefined,
    venue: data.publicationTitle ?? data.proceedingsTitle ?? data.bookTitle,
    url: data.url ?? (data.DOI ? `https://doi.org/${data.DOI}` : ""),
    doi: data.DOI,
    arxiv: /arxiv\.org\/abs\/(.+)$/.exec(data.url ?? "")?.[1],
    abstract: data.abstractNote ?? "",
  };
}

export function zoteroBackend(http: Http): Backend {
  return {
    name: "zotero",
    async search(query, limit) {
      const items = (await http.json(
        `${ZOTERO_URL}/items/top?q=${encodeURIComponent(query)}&limit=${limit}&format=json`,
      )) as Item[];
      return items.flatMap((item) => toPaper(item) ?? []);
    },
    async get(key) {
      const paper = toPaper(
        (await http.json(`${ZOTERO_URL}/items/${encodeURIComponent(key)}?format=json`)) as Item,
      );
      if (!paper) throw new Error(`Zotero item ${key} is not a citable item`);
      return paper;
    },
  };
}
