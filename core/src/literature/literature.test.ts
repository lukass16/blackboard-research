import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { initGraph, openGraph } from "../graph/store.js";
import { parseAtom } from "./arxiv.js";
import { formatBibtex, parseBibtex } from "./bibtex.js";
import { Http } from "./http.js";
import { openLiterature } from "./literature.js";
import { callLiteratureTool } from "./mcp.js";
import { toPaper as openalexPaper, readAbstract } from "./openalex.js";
import { citedIds, openSources } from "./sources.js";
import { toPaper as zoteroPaper } from "./zotero.js";

const ATOM = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <entry>
    <id>http://arxiv.org/abs/2105.01234v2</id>
    <published>2021-05-04T10:00:00Z</published>
    <title>Temporal trapping &amp; cross-phase
      modulation in fibers</title>
    <summary>  Pulses trap one another through XPM.
      We show a 2-mode identity.  </summary>
    <author><name>Ada Lovelace</name></author>
    <author><name>Gustave Eiffel</name></author>
    <arxiv:journal_ref xmlns:arxiv="http://arxiv.org/schemas/atom">Opt. Lett. 46 (2021)</arxiv:journal_ref>
  </entry>
</feed>`;

const BIB = `@comment{ignored}
@article{Smith:2020,
  author = {Smith, Jane and Bob Jones},
  title = {Cross-phase {modulation} in
    optical fibers},
  year = 2020,
  journal = "Phys. Rev. A",
  doi = {10.1103/abc},
  abstract = {A short abstract.}
}
@misc{noTitle, year = 2001}`;

/** A fake network: answers by URL substring, and counts calls. */
function fakeHttp(routes: Record<string, string | Error>) {
  const calls: string[] = [];
  const http = new Http(
    async (url) => {
      calls.push(url);
      const hit = Object.entries(routes).find(([part]) => url.includes(part));
      if (!hit) return { ok: false, status: 404, text: async () => "" };
      if (hit[1] instanceof Error) throw hit[1];
      return { ok: true, status: 200, text: async () => hit[1] as string };
    },
    {},
    async () => {},
  );
  return { http, calls };
}

async function project() {
  return mkdtemp(path.join(tmpdir(), "lilac-lit-"));
}

test("arXiv Atom becomes a paper with a stable ref", () => {
  const [paper] = parseAtom(ATOM);
  assert.equal(paper?.ref, "arxiv:2105.01234");
  assert.equal(paper?.title, "Temporal trapping & cross-phase modulation in fibers");
  assert.deepEqual(paper?.authors, ["Ada Lovelace", "Gustave Eiffel"]);
  assert.equal(paper?.year, 2021);
  assert.equal(paper?.venue, "Opt. Lett. 46 (2021)");
  assert.equal(paper?.abstract, "Pulses trap one another through XPM. We show a 2-mode identity.");
});

test("OpenAlex abstracts are rebuilt from the inverted index", () => {
  assert.equal(readAbstract({ XPM: [2], Cross: [0], phase: [1] }), "Cross phase XPM");
  const paper = openalexPaper({
    id: "https://openalex.org/W42",
    doi: "https://doi.org/10.1/x",
    title: "T",
    publication_year: 2019,
    authorships: [{ author: { display_name: "G. Agrawal" } }],
    primary_location: { source: { display_name: "Book" } },
  });
  assert.equal(paper?.ref, "openalex:W42");
  assert.equal(paper?.doi, "10.1/x");
  assert.equal(paper?.url, "https://doi.org/10.1/x");
});

test("Zotero items map to papers and skip attachments", () => {
  const paper = zoteroPaper({
    key: "ABCD1234",
    data: {
      itemType: "journalArticle",
      title: "Solitons",
      creators: [
        { creatorType: "author", firstName: "Hermann", lastName: "Haus" },
        { creatorType: "editor", name: "X" },
      ],
      date: "1993-06",
      publicationTitle: "JOSA B",
    },
  });
  assert.equal(paper?.ref, "zotero:ABCD1234");
  assert.deepEqual(paper?.authors, ["Hermann Haus"]);
  assert.equal(paper?.year, 1993);
  assert.equal(zoteroPaper({ key: "K", data: { itemType: "attachment", title: "x.pdf" } }), undefined);
});

test("BibTeX parses, skips entries with no title, and formats back", () => {
  const papers = parseBibtex(BIB);
  assert.equal(papers.length, 1);
  const [paper] = papers;
  assert.equal(paper?.ref, "bibtex:Smith:2020");
  assert.equal(paper?.title, "Cross-phase modulation in optical fibers");
  assert.deepEqual(paper?.authors, ["Jane Smith", "Bob Jones"]);
  assert.equal(paper?.venue, "Phys. Rev. A");
  const bib = formatBibtex({
    ...(paper as NonNullable<typeof paper>),
    id: "smith2020cross",
    accessed: "",
    hash: "",
  });
  assert.match(bib, /^@article\{smith2020cross,/);
  assert.match(bib, /author = \{Jane Smith and Bob Jones\}/);
  assert.match(bib, /title = \{\{Cross-phase modulation in optical fibers\}\}/);
});

test("citedIds reads MyST cites and ignores fenced code", () => {
  const note = "See {cite}`a1, b2` and {cite:t}`c3`.\n\n```\n{cite}`ignored`\n```\n";
  assert.deepEqual(citedIds(note), ["a1", "b2", "c3"]);
});

test("a paper is cached once, references.bib is rebuilt, and an unknown id is refused", async () => {
  const dir = await project();
  try {
    const { http } = fakeHttp({ "export.arxiv.org": ATOM });
    const literature = await openLiterature(dir, http);
    const first = await literature.add("arxiv:2105.01234");
    assert.equal(first.added, true);
    assert.equal(first.source.id, "lovelace2021temporal");
    const again = await literature.add("arxiv:2105.01234");
    assert.equal(again.added, false);
    assert.equal(again.source.id, first.source.id);

    // The paper is a row of the library graph, with its citation key in `meta`.
    const cached = await readFile(path.join(dir, first.source.file), "utf8");
    assert.equal(
      first.source.file,
      ".lilac/graphs/library/items/temporal-trapping-cross-phase-modulation-in-fibers.md",
    );
    assert.match(cached, /title: Temporal trapping/);
    assert.match(cached, /cite: lovelace2021temporal\n {2}ref: arxiv:2105\.01234/);
    assert.match(
      cached,
      /## Abstract\n\nPulses trap one another through XPM\. We show a 2-mode identity\.\n$/,
    );
    assert.deepEqual((await literature.sources.list())[0]?.authors, ["Ada Lovelace", "Gustave Eiffel"]);

    await literature.importBibtex(BIB);
    const bib = await readFile(path.join(dir, "references.bib"), "utf8");
    assert.match(bib, /@article\{lovelace2021temporal,/);
    assert.match(bib, /@article\{smith2020cross,/);

    await literature.sources.assertCitable("Trapping {cite}`lovelace2021temporal,smith2020cross`.");
    await assert.rejects(
      literature.sources.assertCitable("Made up {cite}`nobody1999nothing`."),
      /Unknown source: nobody1999nothing/,
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("search skips a Zotero that is not running and marks cached hits", async () => {
  const dir = await project();
  try {
    const { http } = fakeHttp({
      "export.arxiv.org": ATOM,
      "api.openalex.org": JSON.stringify({ results: [] }),
      localhost: new Error("connect ECONNREFUSED"),
    });
    const literature = await openLiterature(dir, http);
    await literature.add("arxiv:2105.01234");
    const { results, skipped } = await literature.search("temporal trapping");
    assert.equal(results.length, 1);
    assert.equal(results[0]?.cached, "lovelace2021temporal");
    assert.match(skipped.zotero ?? "", /Zotero is not reachable/);
    assert.equal(skipped.arxiv, undefined);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("the client talks only to literature hosts, and paces each host", async () => {
  const { http } = fakeHttp({});
  await assert.rejects(http.text("https://scholar.google.com/scholar?q=x"), /not a literature host/);

  const sleeps: number[] = [];
  let now = 1_000_000;
  const realNow = Date.now;
  Date.now = () => now;
  try {
    const paced = new Http(
      async () => ({ ok: true, status: 200, text: async () => "" }),
      { "export.arxiv.org": 3000 },
      async (ms) => {
        sleeps.push(ms);
        now += ms;
      },
    );
    await paced.text("https://export.arxiv.org/api/query?a=1");
    await paced.text("https://export.arxiv.org/api/query?a=2");
    assert.deepEqual(sleeps, [3000]);
  } finally {
    Date.now = realNow;
  }
});

test("the cite tool returns the citation, and the core's refusal reaches the agent", async () => {
  const call = async (method: string, params: unknown) => {
    if (method !== "sources/cite") throw new Error(`unexpected ${method}`);
    const { ids } = params as { ids: string[] };
    if (ids.includes("ghost")) throw new Error("Unknown source: ghost");
    return { markdown: `{cite}\`${ids.join(",")}\`` };
  };
  assert.deepEqual(await callLiteratureTool("cite", { ids: ["a", "b"] }, call), { markdown: "{cite}`a,b`" });
  await assert.rejects(callLiteratureTool("cite", { ids: ["ghost"] }, call), /Unknown source: ghost/);
  assert.equal(await callLiteratureTool("start_run", {}, call), undefined);
});

test("the old .lilac/sources cache is imported once with its keys, so an earlier note still cites", async () => {
  const dir = await project();
  try {
    await mkdir(path.join(dir, ".lilac/sources"), { recursive: true });
    await writeFile(
      path.join(dir, ".lilac/sources/old2019note.md"),
      "---\nid: old2019note\nref: arxiv:1901.00001\ntitle: An old paper\nauthors:\n  - Ada Lovelace\nyear: 2019\nurl: https://arxiv.org/abs/1901.00001\narxiv: 1901.00001\naccessed: 2026-01-02\nhash: abc123\n---\n\nThe old abstract.\n",
    );
    const sources = await openSources(dir);
    await sources.assertCitable("Earlier work {cite}`old2019note`.");
    const [old] = await sources.list();
    assert.equal(old?.id, "old2019note");
    assert.equal(old?.abstract, "The old abstract.");
    assert.equal(old?.file, ".lilac/graphs/library/items/an-old-paper.md");

    // A second open changes nothing, and so does adding the same paper again.
    const again = await (await openSources(dir)).add({
      ...(old as NonNullable<typeof old>),
      ref: "arxiv:1901.00001",
    });
    assert.equal(again.added, false);
    assert.equal((await sources.list()).length, 1);
    assert.deepEqual(await readdir(path.join(dir, ".lilac/graphs/library/items")), ["an-old-paper.md"]);
    assert.equal((await readdir(path.join(dir, ".lilac/sources"))).length, 1);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("a paper with the same DOI or arXiv id is the row already there, whichever way it arrives", async () => {
  const dir = await project();
  try {
    const { http } = fakeHttp({ "export.arxiv.org": ATOM });
    const literature = await openLiterature(dir, http);
    const first = await literature.add("arxiv:2105.01234");
    const [same] = await literature.importBibtex(
      "@article{lov21, title = {Temporal trapping}, author = {Lovelace, Ada}, year = 2021, archiveprefix = {arXiv}, eprint = {2105.01234}}",
    );
    assert.equal(same?.added, false);
    assert.equal(same?.source.id, first.source.id);
    assert.equal((await literature.sources.list()).length, 1);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("a paper goes to the named graph, keeps its key from the library, and is listed only for graphs in reach", async () => {
  const dir = await project();
  try {
    const { http } = fakeHttp({ "export.arxiv.org": ATOM });
    const literature = await openLiterature(dir, http);
    const library = await literature.add("arxiv:2105.01234");
    await initGraph(path.join(dir, ".lilac/graphs/theory"), "theory");
    const shelved = await literature.add("arxiv:2105.01234", "theory");
    assert.equal(shelved.added, true);
    assert.equal(shelved.source.id, library.source.id);
    assert.equal(
      shelved.source.file,
      ".lilac/graphs/theory/items/temporal-trapping-cross-phase-modulation-in-fibers.md",
    );

    const [bib] = await literature.importBibtex(BIB, "theory");
    assert.equal(bib?.source.file.startsWith(".lilac/graphs/theory/"), true);
    assert.deepEqual(
      (await literature.sources.list(["theory"])).map((source) => source.id),
      ["lovelace2021temporal", "smith2020cross"],
    );
    // The library does not hold the paper that only the theory graph has.
    assert.deepEqual(
      (await literature.sources.list(["library"])).map((source) => source.id),
      ["lovelace2021temporal"],
    );
    await assert.rejects(
      literature.sources.assertCitable("{cite}`smith2020cross`", ["library"]),
      /Unknown source: smith2020cross/,
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("the literature tools pass the calling member and the graph to the core", async () => {
  const calls: Array<[string, unknown]> = [];
  const call = async (method: string, params: unknown) => {
    calls.push([method, params]);
    return method === "literature/add" ? { source: { id: "a1", title: "T" }, added: true } : [];
  };
  await callLiteratureTool("add_source", { ref: "arxiv:1", graph: "theory" }, call, "Theory");
  await callLiteratureTool("list_sources", {}, call, "Theory");
  await callLiteratureTool("list_sources", {}, call);
  assert.deepEqual(calls, [
    ["literature/add", { ref: "arxiv:1", graph: "theory", agent: "Theory" }],
    ["sources/list", { agent: "Theory" }],
    ["sources/list", undefined],
  ]);
});

test("a paper's text for quote checks is its abstract and converted artefact, never the agent's overview", async () => {
  const dir = await project();
  try {
    const { http } = fakeHttp({ "export.arxiv.org": ATOM });
    const literature = await openLiterature(dir, http);
    const { source } = await literature.add("arxiv:2105.01234");
    const row = path.join(dir, source.file);
    await writeFile(row, `${await readFile(row, "utf8")}\n## Overview\nAn invented secret finding.\n`);
    const graphDirectory = path.dirname(path.dirname(row));
    await mkdir(path.join(graphDirectory, "artefacts"), { recursive: true });
    await writeFile(
      path.join(graphDirectory, "artefacts", `${path.basename(row, ".md")}.html`),
      "<html><body><main><p>The converted body says the gain doubles.</p></main></body></html>",
    );
    const text = (await (await openSources(dir)).readTexts()).get(source.id) ?? "";
    assert.match(text, /Pulses trap one another through XPM/);
    assert.match(text, /The converted body says the gain doubles\./);
    assert.equal(text.includes("invented secret"), false);
    assert.equal((await (await openSources(dir)).readTexts(["theory"])).size, 0);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("a paper added through the literature tools is linked to the papers already there", async () => {
  const dir = await project();
  try {
    const atom = (id: string, title: string) =>
      ATOM.replace("2105.01234v2", `${id}v1`).replace(/<title>[\s\S]*?<\/title>/, `<title>${title}</title>`);
    const work = (id: string, refs: string[]) =>
      JSON.stringify({ id: `https://openalex.org/${id}`, referenced_works: refs });
    const { http } = fakeHttp({
      "id_list=2101.00001": atom("2101.00001", "Older fibers"),
      "id_list=2102.00002": atom("2102.00002", "Newer fibers"),
      "id_list=2103.00003": atom("2103.00003", "Unrelated optics"),
      "doi:10.48550/arXiv.2101.00001": work("W1", []),
      "doi:10.48550/arXiv.2102.00002": work("W2", ["https://openalex.org/W1"]),
      "doi:10.48550/arXiv.2103.00003": work("W3", []),
    });
    const literature = await openLiterature(dir, http);
    await literature.add("arxiv:2101.00001");
    const newer = await literature.add("arxiv:2102.00002");
    await literature.add("arxiv:2103.00003");

    const library = await openGraph(path.join(dir, ".lilac", "graphs", "library"));
    const rows = library.list("items");
    const named = (title: string) => rows.find((row) => row.title === title);
    // The newer paper cites the older one; the unrelated paper cites nothing and is cited by no one.
    assert.deepEqual(named("Newer fibers")?.cites, [named("Older fibers")?.id]);
    assert.deepEqual(named("Unrelated optics")?.cites, []);
    assert.equal(named("Older fibers")?.meta?.openalex, "W1");
    assert.equal(newer.added, true);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("a paper whose links cannot be checked is still added", async () => {
  const dir = await project();
  try {
    const { http } = fakeHttp({ "export.arxiv.org": ATOM, "api.openalex.org": new Error("offline") });
    const literature = await openLiterature(dir, http);
    assert.equal((await literature.add("arxiv:2105.01234")).added, true);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
