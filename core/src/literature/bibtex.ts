import type { Paper, Source } from "./types.js";

/** Fallback for items that come from no API: a `.bib` file, for example exported from Zotero or Scholar. */

/** Every entry in a BibTeX file as a paper whose ref is `bibtex:<key>`. */
export function parseBibtex(text: string): Paper[] {
  const papers: Paper[] = [];
  const start = /@(\w+)\s*[{(]/g;
  for (let head = start.exec(text); head; head = start.exec(text)) {
    if (["comment", "string", "preamble"].includes((head[1] ?? "").toLowerCase())) continue;
    const { fields, key, end } = readEntry(text, start.lastIndex);
    start.lastIndex = end;
    const title = fields.title;
    if (!key || !title) continue;
    const authors = (fields.author ?? "")
      .split(/\s+and\s+/)
      .map((name) => {
        // "Family, Given" → "Given Family"
        const [family, given] = name.split(/\s*,\s*/);
        return (given ? `${given} ${family}` : name).trim();
      })
      .filter(Boolean);
    const year = Number(/\d{4}/.exec(fields.year ?? fields.date ?? "")?.[0]);
    const archived = /arxiv/i.test(fields.archiveprefix ?? fields.eprinttype ?? "");
    papers.push({
      ref: `bibtex:${key}`,
      title,
      authors,
      year: year || undefined,
      venue: fields.journal ?? fields.journaltitle ?? fields.booktitle,
      url: fields.url ?? (fields.doi ? `https://doi.org/${fields.doi}` : ""),
      doi: fields.doi,
      arxiv: archived ? fields.eprint : undefined,
      abstract: fields.abstract ?? "",
    });
  }
  return papers;
}

/** Reads `key, name = value, ...` up to the entry's closing brace. */
function readEntry(text: string, from: number) {
  const fields: Record<string, string> = {};
  let i = from;
  const comma = text.indexOf(",", i);
  const key = (comma < 0 ? "" : text.slice(i, comma)).trim();
  i = comma < 0 ? text.length : comma + 1;
  for (;;) {
    const name = /^[\s,]*([\w-]+)\s*=\s*/.exec(text.slice(i));
    if (!name) break;
    i += name[0].length;
    const value = readValue(text, i);
    fields[(name[1] ?? "").toLowerCase()] = value.text;
    i = value.end;
  }
  const close = text.indexOf("}", i);
  return { fields, key, end: close < 0 ? text.length : close + 1 };
}

/** A `{braced}`, `"quoted"`, or bare value, with nested braces and whitespace flattened. */
function readValue(text: string, from: number) {
  const open = text[from];
  let i = from;
  if (open === "{" || open === '"') {
    let depth = 0;
    for (; i < text.length; i++) {
      const char = text[i];
      if (char === "{") depth++;
      else if (char === "}") depth--;
      if (depth === 0 && (char === "}" || (open === '"' && i > from && char === '"'))) break;
    }
    const raw = text.slice(from + 1, i);
    return { text: clean(raw), end: i + 1 };
  }
  const bare = /^[^,}\n]*/.exec(text.slice(from))?.[0] ?? "";
  return { text: clean(bare), end: from + bare.length };
}

const clean = (raw: string) => raw.replace(/[{}]/g, "").replace(/\s+/g, " ").trim();

/** One BibTeX entry for a cached source. The id is the cite key. */
export function formatBibtex(source: Source): string {
  const lines = [
    `@${(source.arxiv || source.ref.startsWith("link:")) && !source.venue ? "misc" : "article"}{${source.id},`,
  ];
  const field = (name: string, value: string | number | undefined) => {
    if (value === undefined || value === "") return;
    // "&", "%", "#" are special to LaTeX. A brace pair keeps the title's capitals.
    const safe = String(value).replace(/([&%#])/g, "\\$1");
    lines.push(`  ${name} = {${name === "title" ? `{${safe}}` : safe}},`);
  };
  field("title", source.title);
  field("author", source.authors.join(" and "));
  field("year", source.year);
  field("journal", source.venue);
  field("doi", source.doi);
  field("url", source.url);
  if (source.arxiv) {
    field("eprint", source.arxiv);
    field("archiveprefix", "arXiv");
  }
  lines.push("}");
  return lines.join("\n");
}
