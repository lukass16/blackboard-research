/** Link identity: `canonicalRef` turns any spelling of a link into one key, `kindOf` guesses what it is. */

// Query parameters that only say where a click came from.
const TRACKING = /^(utm_.*|fbclid|gclid|igshid|mc_.*|ref|ref_src|ref_url)$/i;

// New-style `1706.03762` and old-style `hep-th/9901001`, with an optional version suffix.
const ARXIV_ID = /^(\d{4}\.\d{4,5}|[a-z-]+(?:\.[A-Za-z]{2})?\/\d{7})(?:v\d+)?$/;

/** Parse a link, tolerating a missing scheme. Returns undefined for anything that is not a web link. */
function parseLink(link: string): URL | undefined {
  try {
    return new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(link) ? link : `https://${link}`);
  } catch {
    return undefined;
  }
}

/** Host without `www.`, lowercase. */
function hostOf(url: URL): string {
  return url.hostname.toLowerCase().replace(/^www\./, "");
}

/** arXiv id from an abs, pdf, or html path, without the version. */
function arxivId(path: string): string | undefined {
  const rest = path.replace(/^\/(abs|pdf|html)\//, "");
  if (rest === path) return undefined;
  return ARXIV_ID.exec(rest.replace(/\.pdf$/, "").replace(/\/+$/, ""))?.[1];
}

/**
 * One key per item, however its link is spelled: `arxiv:1706.03762`, `doi:10.1/x`, `github:owner/repo`,
 * `x:<status id>`, `youtube:<id>`, `zotero:<key>`, `openalex:<id>`, `bibtex:<key>`, `lilac:artefact/<id>` (a row
 * that is its own artefact), or `url:<host><path>`.
 * Every write path and merge compares these keys, so two rows are the same item when any key matches.
 */
export function canonicalRef(link: string): string {
  const trimmed = link.trim();
  const bare = /^(arxiv|doi|zotero|openalex|bibtex|lilac):(.+)$/i.exec(trimmed);
  if (bare) {
    const scheme = bare[1].toLowerCase();
    const key =
      scheme === "doi" ? bare[2].toLowerCase() : scheme === "arxiv" ? bare[2].replace(/v\d+$/, "") : bare[2];
    return `${scheme}:${key}`;
  }

  const url = parseLink(trimmed);
  if (!url) return `url:${trimmed}`;
  const host = hostOf(url);
  const path = url.pathname.replace(/\/+$/, "");

  if (host === "arxiv.org" || host === "export.arxiv.org") {
    const id = arxivId(path);
    if (id) return `arxiv:${id}`;
  }
  if (host === "doi.org" || host === "dx.doi.org") {
    const doi = decodeURIComponent(path.slice(1)).toLowerCase();
    if (doi.startsWith("10.")) return `doi:${doi}`;
  }
  if (host === "github.com") {
    const [owner, repo] = path.slice(1).split("/");
    if (owner && repo) return `github:${owner}/${repo.replace(/\.git$/, "")}`.toLowerCase();
  }
  if (host === "x.com" || host === "twitter.com") {
    const status = /\/status(?:es)?\/(\d+)/.exec(path)?.[1];
    if (status) return `x:${status}`;
  }
  if (host === "youtu.be") return `youtube:${path.slice(1)}`;
  if (host === "youtube.com" || host === "m.youtube.com") {
    const id = url.searchParams.get("v") ?? /^\/(?:shorts|embed|live)\/([\w-]+)/.exec(path)?.[1];
    if (id) return `youtube:${id}`;
  }

  // Anything else: host and path, with the tracking noise, the fragment, and the scheme gone.
  const params = [...url.searchParams].filter(([name]) => !TRACKING.test(name));
  const query = params.length ? `?${new URLSearchParams(params)}` : "";
  return `url:${host}${path}${query}`;
}

// What a host usually is, so `kindOf` is a lookup rather than a chain of conditions.
const HOST_KINDS: [kind: string, hosts: string[]][] = [
  ["paper", ["arxiv.org", "export.arxiv.org", "doi.org", "dx.doi.org", "openreview.net", "aclanthology.org"]],
  ["paper", ["semanticscholar.org", "biorxiv.org", "medrxiv.org", "nature.com", "science.org", "ieee.org"]],
  ["video", ["youtube.com", "m.youtube.com", "youtu.be", "vimeo.com"]],
  ["repo", ["github.com", "gitlab.com"]],
  ["thread", ["x.com", "twitter.com", "bsky.app", "reddit.com", "news.ycombinator.com"]],
  ["doc", ["notion.so", "notion.site", "docs.google.com", "drive.google.com"]],
  ["post", ["medium.com", "substack.com", "lesswrong.com", "alignmentforum.org"]],
];

/** Guess what a link is: paper, post, video, repo, thread, site, doc, or other. */
export function kindOf(link: string): string {
  if (/^lilac:artefact\//i.test(link.trim())) return "artefact";
  const url = parseLink(link.trim());
  if (!url) return /^(arxiv|doi|zotero|openalex|bibtex):/i.test(link.trim()) ? "paper" : "other";
  const host = hostOf(url);
  if (/\.pdf$/i.test(url.pathname)) return "paper";
  const hit = HOST_KINDS.find(([, hosts]) => hosts.some((h) => host === h || host.endsWith(`.${h}`)));
  if (hit) return hit[0];
  return /(^|\.)blog\.|^blog\./.test(host) || /^\/(blog|posts?)\//.test(url.pathname) ? "post" : "site";
}
