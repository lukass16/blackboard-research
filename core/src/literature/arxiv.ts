import type { Http } from "./http.js";
import type { Backend, Paper } from "./types.js";

/** arXiv's Atom API: https://info.arxiv.org/help/api/user-manual.html */
const API = "https://export.arxiv.org/api/query";

const ENTITIES: Record<string, string> = {
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&apos;": "'",
};

/** Text of the first `<tag>` in an XML chunk, entities decoded and whitespace flattened. */
function tag(xml: string, name: string) {
  const match = new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`).exec(xml);
  return match?.[1]
    ?.replace(/&(amp|lt|gt|quot|apos);/g, (entity) => ENTITIES[entity] ?? entity)
    .replace(/\s+/g, " ")
    .trim();
}

/** Every `<entry>` of an Atom feed as a paper. */
export function parseAtom(xml: string): Paper[] {
  return [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)].flatMap(([, entry = ""]) => {
    // `http://arxiv.org/abs/2301.00001v2`, or an old id such as `hep-th/9901001v1`
    const id = /arxiv\.org\/abs\/(.+?)(?:v\d+)?$/.exec(tag(entry, "id") ?? "")?.[1];
    const title = tag(entry, "title");
    if (!id || !title) return [];
    return [
      {
        ref: `arxiv:${id}`,
        title,
        authors: [...entry.matchAll(/<author>[\s\S]*?<name>([\s\S]*?)<\/name>/g)].map(([, name = ""]) =>
          name.replace(/\s+/g, " ").trim(),
        ),
        year: Number(tag(entry, "published")?.slice(0, 4)) || undefined,
        date: tag(entry, "published")?.slice(0, 10),
        venue: tag(entry, "arxiv:journal_ref"),
        url: `https://arxiv.org/abs/${id}`,
        doi: tag(entry, "arxiv:doi"),
        arxiv: id,
        abstract: tag(entry, "summary") ?? "",
      },
    ];
  });
}

export function arxivBackend(http: Http): Backend {
  return {
    name: "arxiv",
    async search(query, limit) {
      // Every word must appear somewhere in the record.
      const terms = query
        .split(/\s+/)
        .filter(Boolean)
        .map((word) => `all:${encodeURIComponent(word)}`)
        .join("+AND+");
      const xml = await http.text(`${API}?search_query=${terms}&max_results=${limit}`);
      return parseAtom(xml);
    },
    async get(key) {
      const [paper] = parseAtom(await http.text(`${API}?id_list=${encodeURIComponent(key)}`));
      if (!paper) throw new Error(`arXiv has no paper ${key}`);
      return paper;
    },
  };
}
