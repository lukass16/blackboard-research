import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { parse } from "smol-toml";
import type { HostGate, Http } from "../../literature/http.js";
import type { Literature } from "../../literature/literature.js";
import type { Source } from "../../literature/types.js";
import type { Project, ProjectConfig } from "../../project.js";
import type { LinkInfo } from "../../protocol.js";
import { pagePaper } from "./page.js";

/**
 * A project's context is its folder plus the links it names in `[context] links`. Each link is
 * fetched once and cached as a row of the library graph (the literature layer's cache), so an agent
 * reads a file instead of the web. A link is a web page, an arXiv paper (`arxiv:<id>` or its URL), or
 * a DOI. Fetches go through the literature `Http` door with a host gate, so the network policy applies.
 */

const ARXIV =
  /^(?:arxiv:|https?:\/\/(?:www\.)?arxiv\.org\/(?:abs|pdf)\/)([a-z-]+(?:\.[a-z]{2})?\/\d{7}|\d{4}\.\d{4,5})(?:v\d+)?(?:\.pdf)?\/?$/i;
const DOI = /^(?:doi:|https?:\/\/(?:dx\.)?doi\.org\/)(10\.\S+)$/i;

/** Which cached source a link ends up as: by arXiv id, by DOI, or by `link:<url>` for a page. */
function classify(link: string) {
  const arxiv = ARXIV.exec(link)?.[1];
  if (arxiv) return { ref: `arxiv:${arxiv}`, matches: (source: Source) => source.arxiv === arxiv };
  const doi = DOI.exec(link)?.[1];
  if (doi) {
    return {
      ref: `doi:${doi}`,
      matches: (source: Source) => source.doi?.toLowerCase() === doi.toLowerCase(),
    };
  }
  let url: URL | undefined;
  try {
    url = new URL(link);
  } catch {}
  if (url?.protocol !== "http:" && url?.protocol !== "https:") {
    throw new Error(`${link} is not a web address, arxiv:<id>, or doi:<doi>`);
  }
  return { ref: undefined, matches: (source: Source) => source.ref === `link:${link}` };
}

/** What an agent is told about a cached link. */
export type LinkedSource = { title: string; url: string; summary: string; file: string };

/** First line of prose, for a one-line summary. */
function summarize(text: string) {
  const line = text.split("\n").find((row) => row.trim() && !row.startsWith("#")) ?? "";
  const flat = line.replace(/\s+/g, " ").trim();
  return flat.length > 160 ? `${flat.slice(0, 159)}…` : flat;
}

/** Rewrite `links` under `[context]` in lilac.toml, leaving comments and other tables as written. */
async function saveLinks(project: Project, links: string[]) {
  const file = path.join(project.root, "lilac.toml");
  const current = await readFile(file, "utf8").catch(() => "");
  const array = links.length ? `[\n${links.map((link) => `  ${JSON.stringify(link)},`).join("\n")}\n]` : "[]";
  const entry = `links = ${array}`;
  const header = /^\[context\][ \t]*$/m.exec(current);
  let next: string;
  if (!header) {
    next = `${current}${current === "" || current.endsWith("\n\n") ? "" : current.endsWith("\n") ? "\n" : "\n\n"}[context]\n${entry}\n`;
  } else {
    // The table runs to the next header; replace its `links` entry or add one under the header.
    const start = header.index + header[0].length;
    const end = current.slice(start).search(/^\[/m);
    const body = current.slice(start, end < 0 ? undefined : start + end);
    const existing = /^links[ \t]*=[ \t]*\[[\s\S]*?\]/m;
    const replaced = existing.test(body) ? body.replace(existing, entry) : `\n${entry}${body}`;
    next = current.slice(0, start) + replaced + (end < 0 ? "" : current.slice(start + end));
  }
  // Parse before writing, so a broken edit never lands in the user's file.
  const config = parse(next) as ProjectConfig;
  await writeFile(file, next);
  project.config.context = { ...project.config.context, links: config.context?.links ?? [] };
}

export function openLinks({
  project,
  literature,
  http,
  gate,
  onChange,
}: {
  project: Project;
  literature: Literature;
  http: Http;
  // Whether this host may be reached: the sandbox's allowlist, then a prompt.
  gate: HostGate;
  // Called when a link starts or finishes fetching.
  onChange: () => void;
}) {
  const { sources } = literature;
  // The last fetch of each link, this session. A link not here is `cached` if its file exists, else `new`.
  const progress = new Map<string, Pick<LinkInfo, "state" | "error">>();
  const links = () => project.config.context?.links ?? [];

  const cachedCopy = async (link: string) => {
    const { matches } = classify(link);
    return (await sources.list()).find(matches);
  };

  async function info(url: string): Promise<LinkInfo> {
    const copy = await cachedCopy(url).catch(() => undefined);
    const last = progress.get(url);
    const base = { url, title: copy?.title, sourceId: copy?.id };
    if (last?.state === "fetching" || last?.state === "error") return { ...base, ...last };
    return { ...base, state: copy ? "cached" : "new" };
  }

  async function fetchLink(url: string) {
    const { ref } = classify(url);
    // Papers resolve through their backends (cached once, metadata is final); a page is fetched and re-cached.
    if (ref) return literature.add(ref);
    const page = await http.get(url, gate);
    if (page.type.includes("pdf") || /\.pdf$/i.test(new URL(url).pathname)) {
      throw new Error("PDF text is not read yet. Link the paper's arXiv page or DOI instead.");
    }
    if (page.body === "") throw new Error(`Cannot read ${page.type || "an empty page"}`);
    return sources.add(pagePaper(url, page.type, page.body), { refresh: true });
  }

  return {
    list: () => Promise.all(links().map(info)),

    /** Save the link in `lilac.toml`. Fetching is a separate step, so the caller can answer first. */
    async add(url: string) {
      const link = url.trim();
      classify(link);
      if (!links().includes(link)) await saveLinks(project, [...links(), link]);
      return link;
    },

    /** Unlink. The cached file stays: a note may already cite it. */
    async remove(url: string) {
      progress.delete(url);
      await saveLinks(
        project,
        links().filter((link) => link !== url),
      );
    },

    /** Fetch one link and cache it. Never rejects: a failure becomes the link's `error`. */
    async fetch(url: string) {
      if (progress.get(url)?.state === "fetching") return;
      progress.set(url, { state: "fetching" });
      onChange();
      try {
        await fetchLink(url);
        progress.delete(url);
      } catch (error) {
        progress.set(url, { state: "error", error: error instanceof Error ? error.message : String(error) });
      }
      onChange();
    },

    /** Every cached link with its file, for the context provider. A link not fetched yet is left out. */
    async cached(): Promise<LinkedSource[]> {
      const entries = await Promise.all(
        links().map(async (link) => {
          const copy = await cachedCopy(link).catch(() => undefined);
          if (!copy) return [];
          return [
            {
              title: copy.title,
              url: link,
              summary: summarize(copy.abstract),
              file: copy.file,
            },
          ];
        }),
      );
      return entries.flat();
    },
  };
}

export type Links = ReturnType<typeof openLinks>;
