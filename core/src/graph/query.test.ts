import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { runGraphCommand } from "./command.js";
import { queryGraph } from "./query.js";
import type { GraphConfig, Item } from "./types.js";

const NOW = new Date("2026-11-24");
const CONFIG: GraphConfig = {
  name: "demo",
  about: "",
  half_life_days: 365,
  wikilinks: false,
  tags: {},
  suggested: {},
  dismissed: [],
};

/** A row with every field set to a plain default, so a test names only what it cares about. */
const row = (id: string, fields: Partial<Item> = {}): Item => ({
  id,
  list: "items",
  title: id,
  kind: "paper",
  links: [`https://example.org/${id}`],
  added: "2026-11-01",
  read: false,
  tags: [],
  suggested_tags: [],
  entities: [],
  interfaces: [],
  cites: [],
  related: [],
  note: "",
  body: "",
  overview: "",
  abstract: "",
  digest: "",
  ...fields,
});

const ids = (hits: { id: string }[]) => hits.map((hit) => hit.id);

/** Six rows from three fields: biology, economics and physics. */
const ROWS: Item[] = [
  row("protein-structure", {
    title: "Protein structure prediction with deep networks",
    published: "2021-07-15",
    entities: ["AlphaFold"],
    tags: ["biology"],
    cites: ["protein-families"],
    note: "Good paper. Read the structure module again.",
  }),
  row("protein-families", {
    title: "Evolutionary couplings in protein families",
    published: "2019-03-01",
    tags: ["biology"],
    body: "## Abstract\n\nCoevolution of residues predicts which positions touch in the folded structure.\n",
  }),
  row("inflation", {
    title: "Inflation expectations and monetary policy",
    published: "2024-05-01",
    entities: ["central banks"],
    tags: ["economics"],
    overview: "How households form expectations of price growth, and how rate decisions respond.",
  }),
  row("housing-rates", {
    title: "Interest rate pass-through in housing markets",
    published: "2024-06-01",
    tags: ["economics"],
    cites: ["inflation"],
    note: "Mortgage rates lag the policy rate.",
  }),
  row("tokamak", {
    title: "Plasma confinement in tokamak reactors",
    published: "2025-09-01",
    entities: ["tokamak"],
    tags: ["physics"],
    related: ["stellarator"],
    body: "## Abstract\n\nMagnetic confinement keeps a hot plasma away from the walls.\n",
  }),
  row("stellarator", {
    title: "Optimising twisted magnet coils",
    published: "2025-10-01",
    tags: ["physics"],
  }),
];

const query = (question: string, options = {}, rows = ROWS) =>
  queryGraph(CONFIG, rows, question, { now: NOW, ...options });

test("each question returns its field's rows, best first", () => {
  assert.deepEqual(ids(query("protein structure prediction")), ["protein-structure", "protein-families"]);
  assert.deepEqual(ids(query("inflation expectations")), ["inflation", "housing-rates"]);
  assert.deepEqual(ids(query("plasma confinement")), ["tokamak", "stellarator"]);
});

test("a question matches the note, the overview and the abstract, not only the title", () => {
  assert.equal(query("mortgage")[0].id, "housing-rates"); // note
  assert.equal(query("households")[0].id, "inflation"); // overview
  assert.equal(query("residues")[0].id, "protein-families"); // abstract
  assert.equal(query("AlphaFold")[0].id, "protein-structure"); // entity
});

test("a question matches other forms of its words", () => {
  const rows = [row("coding", { title: "Benchmarking coding agents", entities: ["policies"] })];
  assert.equal(query("benchmark for code agent", {}, rows)[0].id, "coding");
  assert.equal(query("policy", {}, rows)[0].id, "coding");
});

test("a title match outranks the same word in the body", () => {
  const rows = [
    row("in-body", { title: "Notes", body: "## Abstract\n\nA study of lattices.\n" }),
    row("in-title", { title: "Lattices", body: "## Abstract\n\nA study of notes.\n" }),
  ];
  assert.deepEqual(ids(query("lattices", {}, rows)), ["in-title", "in-body"]);
});

test("a recent row outranks an equal older one", () => {
  const rows = [
    row("old", { title: "Graph coloring", published: "2012-01-01", cites: [] }),
    row("new", { title: "Graph coloring", published: "2026-10-01" }),
  ];
  assert.deepEqual(ids(query("graph coloring", {}, rows)), ["new", "old"]);
});

test("the frontier is boosted: a row nothing cites beats an equal one that is cited", () => {
  const rows = [
    row("cited", { title: "Sparse recovery", published: "2025-01-01" }),
    row("citing", { title: "Sparse recovery", published: "2025-01-01", cites: ["cited"] }),
  ];
  assert.deepEqual(ids(query("sparse recovery", {}, rows)), ["citing", "cited"]);
});

test("a neighbor with no matching word arrives through an edge, labelled with its hit", () => {
  const hits = query("plasma");
  assert.deepEqual(ids(hits), ["tokamak", "stellarator"]);
  assert.equal(hits[1].via, "tokamak");
  assert.ok(hits[1].score < hits[0].score);
  assert.match(hits[1].text, /via: tokamak \(neighbor\)/);
  assert.match(hits[1].text, /similar topic: tokamak/);
});

test("a row prints its id, title, note, file and edges", () => {
  const [hit] = query("protein structure", { dir: ".lilac/graphs/demo" });
  assert.equal(
    hit.text,
    [
      "[ ] protein-structure  2021-07-15  #biology",
      "  title: Protein structure prediction with deep networks",
      "  note: Good paper. Read the structure module again.",
      "  file: .lilac/graphs/demo/items/protein-structure.md",
      "  cites: protein-families",
    ].join("\n"),
  );
});

test("a shared entity labels a citation and does not link a pair on its own", () => {
  const onlyNames = [
    row("a", { title: "Alpha method", entities: ["BenchX", "ModelY"] }),
    row("b", { title: "Beta method", entities: ["BenchX"] }),
    row("c", { title: "Gamma method", entities: ["BenchX", "ModelY"] }),
  ];
  const alone = query("alpha", {}, onlyNames);
  assert.deepEqual(
    alone.map((hit) => hit.id),
    ["a"],
  );
  assert.doesNotMatch(alone[0].text, /same concept/);

  const cited = [
    row("a", { title: "Alpha method", entities: ["BenchX", "ModelY"], cites: ["b", "c"] }),
    row("b", { title: "Beta method", entities: ["BenchX"] }),
    row("c", { title: "Gamma method", entities: ["BenchX", "ModelY"] }),
  ];
  assert.match(query("alpha", {}, cited)[0].text, /same concept: BenchX \(b, c\), ModelY \(c\)/);
  assert.match(query("alpha", {}, cited)[0].text, /cites: b, c/);
});

test("--tag keeps only rows that hold every tag, neighbors included", () => {
  assert.deepEqual(ids(query("structure policy plasma", { tags: ["economics"] })), [
    "housing-rates",
    "inflation",
  ]);
  assert.deepEqual(ids(query("plasma", { tags: ["biology"] })), []);
});

test("backlog and archive rows are not in the graph", () => {
  const rows = [row("waiting", { title: "Lattices", list: "backlog" }), row("kept", { title: "Lattices" })];
  assert.deepEqual(ids(query("lattices", {}, rows)), ["kept"]);
});

test("a question with no known word, or an empty graph, finds nothing", () => {
  assert.deepEqual(query("zebra"), []);
  assert.deepEqual(query("anything", {}, []), []);
  assert.deepEqual(query("   "), []);
});

test("the output stays under the budget, and a larger budget returns more rows", () => {
  const rows = Array.from({ length: 40 }, (_, i) =>
    row(`row-${i}`, { title: `Lattice study ${i}`, note: "Notes about lattices. ".repeat(20) }),
  );
  const small = query("lattice", { budget: 300 }, rows);
  const large = query("lattice", { budget: 2000 }, rows);
  const size = (hits: { text: string }[]) => hits.map((hit) => hit.text).join("\n\n").length / 4;
  assert.ok(small.length > 0 && size(small) <= 300);
  assert.ok(size(large) <= 2000 && large.length > small.length && large.length < 40);
});

test("2,000 rows rank in under 300 ms", () => {
  const words = Array.from({ length: 300 }, (_, i) => `term${i}`);
  const rows = Array.from({ length: 2000 }, (_, i) =>
    row(`row-${i}`, {
      title: `${words[i % 300]} ${words[(i * 7) % 300]} study`,
      published: `${2000 + (i % 26)}-01-01`,
      entities: [`entity${i % 400}`],
      tags: [`tag${i % 10}`],
      cites: i > 0 ? [`row-${i - 1}`] : [],
      body: `## Abstract\n\n${words.slice(i % 100, (i % 100) + 80).join(" ")}\n`,
    }),
  );
  const start = performance.now();
  const hits = query("term5 term42 study", {}, rows);
  assert.ok(performance.now() - start < 300);
  assert.ok(hits.length > 0);
});

test("lilac graph query prints ranked rows, and rejects a bad budget", async () => {
  const project = await mkdtemp(path.join(tmpdir(), "lilac-query-"));
  try {
    const run = (argv: string[]) => runGraphCommand(argv, project);
    await run(["init", "demo"]);
    const input = path.join(project, "rows.json");
    await writeFile(
      input,
      JSON.stringify([
        {
          links: ["https://example.org/a"],
          title: "Protein folding",
          tags: ["biology"],
          published: "2021-01-01",
        },
        {
          links: ["https://example.org/b"],
          title: "Monetary policy",
          tags: ["economics"],
          published: "2021-01-01",
        },
      ]),
    );
    await run(["upsert", "--json", input]);

    const found = await run(["query", "protein"]);
    assert.equal(found.code, 0);
    assert.match(found.output, /^\[ \] protein-folding {2}2021-01-01 {2}#biology/);
    assert.match(found.output, /file: \.lilac\/graphs\/demo\/items\/protein-folding\.md/);
    assert.doesNotMatch(found.output, /monetary/);

    const json = JSON.parse((await run(["query", "protein", "--json"])).output);
    assert.equal(json[0].id, "protein-folding");

    assert.equal((await run(["query", "protein", "--tag", "economics"])).output, "No rows match.");
    assert.equal((await run(["query", "protein", "--budget", "0"])).code, 2);
    assert.equal((await run(["query"])).code, 2);
  } finally {
    await rm(project, { recursive: true });
  }
});

test("a person's review: rejected rows are left out unless asked for, then rank last, and a human note is searchable", () => {
  const rows = [
    row("weak", { title: "Sparse recovery theory", review: "rejected" }),
    row("solid", {
      title: "Sparse recovery theory",
      review: "accepted",
      human_note: "Reproduced by our lab.",
    }),
  ];
  assert.deepEqual(ids(query("sparse recovery", {}, rows)), ["solid"]);
  assert.deepEqual(ids(query("sparse recovery", { includeRejected: true }, rows)), ["solid", "weak"]);
  assert.equal(query("reproduced", {}, rows)[0].id, "solid");
  assert.match(
    query("sparse", {}, rows)[0].text,
    /review: accepted\n {2}note|review: accepted\n {2}human note: Reproduced by our lab\./,
  );
});
