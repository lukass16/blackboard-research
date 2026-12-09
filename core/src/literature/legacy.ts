import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { parseFields } from "../research/records.js";
import type { Source } from "./types.js";

/** Where the paper cache lived before papers became graph rows. Read once, never written. */
export const LEGACY_SOURCES = ".lilac/sources";

// Shown instead of an empty body, which a record cannot have.
const NO_ABSTRACT = "No abstract was available.";

/** Every paper in the old cache, for the one-time import into the library graph. */
export async function readLegacySources(root: string): Promise<Source[]> {
  const directory = path.join(root, LEGACY_SOURCES);
  const names = await readdir(directory).catch(() => [] as string[]);
  return Promise.all(
    names
      .filter((name) => name.endsWith(".md"))
      .sort()
      .map(async (name) => {
        const fields = parseFields(await readFile(path.join(directory, name), "utf8"));
        const text = (key: string) => (typeof fields[key] === "string" ? (fields[key] as string) : undefined);
        const authors = fields.authors;
        return {
          id: text("id") ?? "",
          ref: text("ref") ?? "",
          title: text("title") ?? "",
          authors: Array.isArray(authors) ? authors : [],
          year: Number(text("year")) || undefined,
          venue: text("venue"),
          url: text("url") ?? "",
          doi: text("doi"),
          arxiv: text("arxiv"),
          abstract: fields.body === NO_ABSTRACT ? "" : fields.body,
          accessed: text("accessed") ?? "",
          hash: text("hash") ?? "",
        };
      }),
  );
}
