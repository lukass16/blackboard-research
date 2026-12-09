import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { parse } from "yaml";
import { Http } from "../literature/http.js";
import { runGraphCommand } from "./command.js";
import { canonicalRef, kindOf } from "./refs.js";
import { GraphError, initGraph, openGraph, resolveGraph } from "./store.js";

const ARXIV = "https://arxiv.org/abs/1706.03762";

/** Every fetch fails, so these tests never reach the network and `add` falls back to the link as the title. */
const offline = new Http(async () => {
  throw new Error("offline");
}, {});

/** `lilac graph` offline. The "skipped <service>" notes an add prints are dropped; edges.test.ts covers them. */
async function run(argv: string[], project: string) {
  const { code, output } = await runGraphCommand(argv, project, { http: offline, gate: () => true, project });
  return {
    code,
    output: output
      .split("\n")
      .filter((line) => !line.startsWith("  skipped "))
      .join("\n"),
  };
}

/** A scratch project folder with an initialized graph at `.lilac/graphs/demo`. */
async function scratch() {
  const project = await mkdtemp(path.join(tmpdir(), "lilac-graph-"));
  await run(["init", "demo"], project);
  return {
    project,
    graph: path.join(project, ".lilac", "graphs", "demo"),
    clean: () => rm(project, { recursive: true }),
  };
}

/** Every file under a graph's list folders, as `list/file` → text, to compare two states. */
async function snapshot(graph: string) {
  const files: Record<string, string> = {};
  for (const list of ["items", "backlog", "archive"])
    for (const file of await readdir(path.join(graph, list)))
      files[`${list}/${file}`] = await readFile(path.join(graph, list, file), "utf8");
  return files;
}

test("canonicalRef gives one key to every spelling of an arXiv link", () => {
  for (const link of [
    "https://arxiv.org/abs/1706.03762",
    "http://www.arxiv.org/abs/1706.03762v3",
    "https://arxiv.org/pdf/1706.03762",
    "https://arxiv.org/pdf/1706.03762v2.pdf",
    "https://arxiv.org/html/1706.03762v1/",
    "https://arxiv.org/abs/1706.03762?utm_source=x#section",
    "arxiv:1706.03762",
  ])
    assert.equal(canonicalRef(link), "arxiv:1706.03762", link);
  assert.equal(canonicalRef("https://arxiv.org/abs/hep-th/9901001v2"), "arxiv:hep-th/9901001");
});

test("canonicalRef covers the other sites and strips tracking noise", () => {
  assert.equal(canonicalRef("https://doi.org/10.1000/ABC"), "doi:10.1000/abc");
  assert.equal(
    canonicalRef("https://github.com/Example-Org/Sorting-Lib/tree/main/docs"),
    "github:example-org/sorting-lib",
  );
  assert.equal(
    canonicalRef("https://github.com/Example-Org/Sorting-Lib.git"),
    "github:example-org/sorting-lib",
  );
  assert.equal(canonicalRef("https://twitter.com/someone/status/1234567890?s=20"), "x:1234567890");
  assert.equal(canonicalRef("https://youtu.be/abc123"), "youtube:abc123");
  assert.equal(canonicalRef("https://www.youtube.com/watch?v=abc123&utm_medium=x"), "youtube:abc123");
  assert.equal(
    canonicalRef("https://www.Example.com/post/?utm_source=a&id=7&fbclid=z#top"),
    "url:example.com/post?id=7",
  );
});

test("kindOf guesses from the link", () => {
  assert.deepEqual(
    [
      "https://arxiv.org/abs/1706.03762",
      "https://youtu.be/x",
      "https://github.com/a/b",
      "https://x.com/a/status/1",
      "https://example.com/p.pdf",
      "https://blog.example.com/a",
      "https://example.com",
    ].map(kindOf),
    ["paper", "video", "repo", "thread", "paper", "post", "site"],
  );
});

test("add prints the new id, writes valid YAML, and a second add is a no-op", async () => {
  const { project, graph, clean } = await scratch();
  const first = await run(
    ["add", ARXIV, "--title", "Sorting: A Controlled Study", "--tag", "evaluation", "--no-link"],
    project,
  );
  assert.deepEqual(first, { code: 0, output: "sorting-a-controlled-study" });

  const before = await snapshot(graph);
  const again = await run(["add", "https://arxiv.org/pdf/1706.03762v2"], project);
  assert.deepEqual(again, { code: 0, output: "sorting-a-controlled-study (items), already here" });
  assert.deepEqual(await snapshot(graph), before);

  const text = before["items/sorting-a-controlled-study.md"];
  const fields = parse(text.split("---")[1]);
  assert.equal(fields.title, "Sorting: A Controlled Study");
  assert.equal(fields.kind, "paper");
  assert.deepEqual(fields.links, [ARXIV]);
  assert.deepEqual(fields.tags, ["evaluation"]);
  assert.equal(fields.read, false);
  assert.match(fields.added, /^\d{4}-\d{2}-\d{2}$/);
  await clean();
});

test("a title with a colon survives a write and a read", async () => {
  const { graph, clean } = await scratch();
  const open = await openGraph(graph);
  const title = "BenchmarkA: Scaling #Eval - 'quotes', \"double\": and a: b";
  await open.add({ links: ["https://example.com/a"], title, authors: ["Ada: Lovelace"] });
  const reopened = await openGraph(graph);
  assert.equal(reopened.list()[0].title, title);
  assert.deepEqual(reopened.list()[0].authors, ["Ada: Lovelace"]);
  await clean();
});

test("an id clash gets a number, and a title with no words falls back to the link", async () => {
  const { graph, clean } = await scratch();
  const open = await openGraph(graph);
  const a = await open.add({ links: ["https://example.com/a"], title: "Same Title" });
  const b = await open.add({ links: ["https://example.com/b"], title: "Same Title" });
  const c = await open.add({ links: ["https://arxiv.org/abs/1512.03385"], title: "!!!" });
  assert.deepEqual([a.item.id, b.item.id, c.item.id], ["same-title", "same-title-2", "arxiv-1512-03385"]);
  await clean();
});

test("set keeps unknown keys, comments, and the body", async () => {
  const { project, graph, clean } = await scratch();
  await writeFile(
    path.join(graph, "items", "paper.md"),
    [
      "---",
      "title: A Paper",
      "links:",
      "  - https://example.com/paper",
      "added: 2026-11-01",
      "rating: 5 # from Obsidian",
      "aliases: [the paper]",
      "read: false",
      "---",
      "",
      "My note.",
      "",
      "## Abstract",
      "",
      "Exact   spacing\tkept.",
      "",
    ].join("\n"),
  );
  const result = await run(
    ["set", "paper", "--read", "--tag", "methods,+sim", "--entity", "BenchmarkA"],
    project,
  );
  assert.equal(result.code, 0);

  const text = await readFile(path.join(graph, "items", "paper.md"), "utf8");
  assert.match(text, /rating: 5 # from Obsidian/);
  assert.match(text, /aliases: \[the paper\]/);
  assert.match(text, /read: true/);
  assert.match(text, /tags: \[methods, sim\]/);
  assert.ok(text.endsWith("\nMy note.\n\n## Abstract\n\nExact   spacing\tkept.\n"));

  await run(["set", "paper", "--tag=-methods", "--note", "New note."], project);
  const edited = await openGraph(graph);
  assert.deepEqual(edited.get("paper")?.tags, ["sim"]);
  assert.equal(edited.get("paper")?.note, "New note.");
  assert.equal(edited.get("paper")?.body, "## Abstract\n\nExact   spacing\tkept.\n");
  await clean();
});

test("set validates cite targets and expands id prefixes", async () => {
  const { project, graph, clean } = await scratch();
  await run(["add", "https://example.com/a", "--title", "Alpha Paper"], project);
  await run(["add", "https://example.com/b", "--title", "Beta Paper"], project);
  assert.equal((await run(["set", "beta", "--cite", "alp"], project)).code, 0);
  assert.deepEqual((await openGraph(graph)).get("beta-paper")?.cites, ["alpha-paper"]);
  assert.equal((await run(["set", "beta", "--cite", "nope"], project)).code, 4);
  assert.equal((await run(["set", "beta", "--cite=-alpha-paper"], project)).code, 0);
  assert.deepEqual((await openGraph(graph)).get("beta-paper")?.cites, []);
  await clean();
});

test("promote, archive, and restore move the file between lists", async () => {
  const { project, graph, clean } = await scratch();
  await run(["add", ARXIV, "--title", "Sorting", "--backlog", "--from", "hook:test"], project);
  const at = (list: string) => readdir(path.join(graph, list));

  assert.deepEqual(await at("backlog"), ["sorting.md"]);
  assert.deepEqual(await run(["promote", "sorting"], project), {
    code: 0,
    output: "sorting: backlog -> items\n  cites 0", // promoting also scans the row for citations
  });
  assert.deepEqual([await at("backlog"), await at("items")], [[], ["sorting.md"]]);

  assert.equal((await run(["archive", "sorting"], project)).output, "sorting: items -> archive");
  assert.deepEqual([await at("items"), await at("archive")], [[], ["sorting.md"]]);

  assert.equal((await run(["restore", "sorting"], project)).output, "sorting: archive -> items");
  assert.equal((await run(["restore", "sorting"], project)).output, "sorting (items), already here");
  const row = (await openGraph(graph)).get("sorting");
  assert.equal(row?.from, "hook:test");
  assert.equal(row?.list, "items");
  await clean();
});

test("a known link in any list is not added again", async () => {
  const { project, graph, clean } = await scratch();
  await run(["add", ARXIV, "--title", "Sorting", "--backlog"], project);
  const again = await run(["add", "https://arxiv.org/pdf/1706.03762", "--from", "hook:other"], project);
  assert.equal(again.output, "sorting (backlog), already here");
  assert.deepEqual(await readdir(path.join(graph, "items")), []);
  await clean();
});

test("upsert twice leaves the same files, and matches rows by link", async () => {
  const { project, graph, clean } = await scratch();
  const rows = [
    {
      title: "One: First",
      links: ["https://arxiv.org/abs/1512.03385"],
      tags: ["a"],
      read: true,
      published: "2026-11-01",
    },
    {
      title: "Two",
      links: ["https://example.com/two", "https://github.com/o/two"],
      entities: ["X"],
      note: "hi",
      list: "backlog",
    },
  ];
  const file = path.join(project, "rows.json");
  await writeFile(file, JSON.stringify(rows));

  const first = await run(["upsert", "--json", file, "--no-link"], project);
  assert.equal(first.output, "2 added, 0 updated");
  const before = await snapshot(graph);
  assert.deepEqual(Object.keys(before), ["items/one-first.md", "backlog/two.md"]);

  const second = await run(["upsert", "--json", file], project);
  assert.equal(second.output, "0 added, 2 updated");
  assert.deepEqual(await snapshot(graph), before);

  // A changed field lands on the row found by a different spelling of its link.
  await writeFile(
    file,
    JSON.stringify({ links: ["https://arxiv.org/pdf/1512.03385v2"], tags: ["a", "b"], list: "archive" }),
  );
  await run(["upsert", "--json", file], project);
  const row = (await openGraph(graph)).get("one-first");
  assert.deepEqual(
    [row?.title, row?.tags, row?.list, row?.read],
    ["One: First", ["a", "b"], "archive", true],
  );
  await clean();
});

test("upsert rejects a bad row with a usage error", async () => {
  const { project, clean } = await scratch();
  const file = path.join(project, "bad.json");
  await writeFile(file, JSON.stringify([{ title: "no links" }]));
  const result = await run(["upsert", "--json", file], project);
  assert.equal(result.code, 2);
  assert.match(result.output, /upsert row 0: links needs at least one link/);
  await clean();
});

test("list filters by list, tag, and unread, and prints JSON", async () => {
  const { project, clean } = await scratch();
  await run(["add", "https://example.com/a", "--title", "Alpha", "--tag", "x"], project);
  await run(["add", "https://example.com/b", "--title", "Beta", "--tag", "y"], project);
  await run(["add", "https://example.com/c", "--title", "Gamma", "--backlog"], project);
  await run(["set", "alpha", "--read"], project);

  const lines = (await run(["list"], project)).output.split("\n");
  assert.deepEqual(
    lines.map((line) => line.split("  ")[0]),
    ["[x] alpha", "[ ] beta"],
  );
  assert.match(lines[1], /Beta {2}#y$/);
  assert.equal((await run(["list", "--unread"], project)).output.split("\n").length, 1);
  assert.match((await run(["list", "--tag", "x"], project)).output, /^\[x\] alpha/);
  assert.match((await run(["list", "--list", "backlog"], project)).output, /gamma/);
  const json = JSON.parse((await run(["list", "--json"], project)).output);
  assert.deepEqual(
    json.map((item: { id: string; list: string }) => [item.id, item.list]),
    [
      ["alpha", "items"],
      ["beta", "items"],
    ],
  );
  assert.equal((await run(["list", "--list", "nope"], project)).code, 2);
  await clean();
});

test("show takes an id, a tag, an entity, or an id prefix, and reports ambiguity and misses", async () => {
  const { project, clean } = await scratch();
  await run(
    ["add", "https://example.com/a", "--title", "Alpha One", "--tag", "sim", "--note", "About alpha."],
    project,
  );
  await run(["add", "https://example.com/b", "--title", "Alpha Two", "--tag", "sim"], project);
  await run(["set", "alpha-one", "--entity", "BenchmarkA"], project);

  const one = await run(["show", "alpha-one"], project);
  assert.equal(one.output.split("\n")[0], "Alpha One");
  assert.match(one.output, /entities: BenchmarkA/);
  assert.match(one.output, /About alpha\.$/);
  assert.equal((await run(["show", "sim"], project)).output.split("\n").length, 2);
  assert.match((await run(["show", "benchmarka"], project)).output, /alpha-one/);
  assert.equal(JSON.parse((await run(["show", "alpha-two", "--json"], project)).output).title, "Alpha Two");

  const ambiguous = await run(["show", "alpha"], project);
  assert.deepEqual(ambiguous, { code: 3, output: "alpha is ambiguous: alpha-one, alpha-two." });
  assert.deepEqual(await run(["show", "zzz"], project), { code: 4, output: "No row zzz." });
  await clean();
});

test("the reader accepts [[wikilinks]] for cites and related, quoted or not", async () => {
  const { graph, clean } = await scratch();
  await writeFile(
    path.join(graph, "items", "b.md"),
    '---\ntitle: B\nlinks: [https://example.com/b]\ncites: [[a]]\nrelated:\n  - "[[c|The C paper]]"\n---\n',
  );
  const row = (await openGraph(graph)).get("b");
  assert.deepEqual([row?.cites, row?.related], [["a"], ["c"]]);
  await clean();
});

test("wikilinks = true writes cites and related as [[id]]", async () => {
  const { graph, clean } = await scratch();
  await writeFile(path.join(graph, "graph.toml"), 'name = "demo"\nwikilinks = true\n');
  const open = await openGraph(graph);
  const a = await open.add({ links: ["https://example.com/a"], title: "A" });
  await open.add({ links: ["https://example.com/b"], title: "B", cites: [a.item.id] });
  assert.match(await readFile(path.join(graph, "items", "b.md"), "utf8"), /cites: \["\[\[a\]\]"\]/);
  assert.deepEqual((await openGraph(graph)).get("b")?.cites, ["a"]);
  await clean();
});

test("init is idempotent and writes the config, the three lists, and the gitignore", async () => {
  const project = await mkdtemp(path.join(tmpdir(), "lilac-graph-"));
  const dir = path.join(project, ".lilac", "graphs", "demo");
  assert.equal(await initGraph(dir), true);
  assert.equal(await initGraph(dir), false);
  assert.deepEqual((await readdir(dir)).sort(), [".gitignore", "archive", "backlog", "graph.toml", "items"]);
  assert.equal(await readFile(path.join(dir, ".gitignore"), "utf8"), ".cache/\n.sync.json\n");
  const opened = await openGraph(dir);
  assert.deepEqual(opened.config, {
    name: "demo",
    about: "",
    half_life_days: 365,
    wikilinks: false,
    tags: {},
    suggested: {},
    dismissed: [],
  });
  await rm(project, { recursive: true });
});

test("init keeps the working clone out of the project's git, once, and leaves a --dir clone alone", async () => {
  const project = await mkdtemp(path.join(tmpdir(), "lilac-graph-"));
  const ignore = path.join(project, ".lilac", ".gitignore");
  await run(["init", "one", "--dir", "elsewhere/one"], project);
  assert.equal(await readFile(ignore, "utf8").catch(() => "none"), "none");

  await mkdir(path.join(project, ".lilac"), { recursive: true });
  await writeFile(ignore, "traces/");
  await run(["init", "a"], project);
  await run(["init", "b"], project);
  assert.equal(await readFile(ignore, "utf8"), "traces/\ngraphs/\n");
  await rm(project, { recursive: true });
});

test("resolveGraph uses the flag, the enclosing graph, or the only graph, and lists candidates otherwise", async () => {
  const { project, graph, clean } = await scratch();
  assert.equal(await resolveGraph(project), graph);
  assert.equal(await resolveGraph(project, "demo"), graph);
  assert.equal(await resolveGraph(project, ".lilac/graphs/demo"), graph);
  assert.equal(await resolveGraph(path.join(graph, "items")), graph);

  await run(["init", "other"], project);
  await assert.rejects(
    resolveGraph(project),
    (error: unknown) =>
      error instanceof GraphError &&
      /pass --graph/.test(error.message) &&
      /demo/.test(error.message) &&
      /other/.test(error.message),
  );
  await assert.rejects(resolveGraph(project, "missing"), /No graph missing/);
  await mkdir(path.join(project, "elsewhere"));
  await assert.rejects(resolveGraph(path.join(project, "elsewhere"), "demo"), /No graph demo/);
  await clean();
});

test("usage errors exit 2", async () => {
  const { project, clean } = await scratch();
  assert.equal((await run([], project)).code, 2);
  assert.equal((await run(["nope"], project)).code, 2);
  assert.equal((await run(["add"], project)).code, 2);
  assert.equal((await run(["add", "https://a.example", "--bogus"], project)).code, 2);
  await run(["add", "https://a.example", "--title", "x"], project);
  assert.equal((await run(["set", "x"], project)).code, 2);
  await clean();
});

test("repeated flags and comma lists both build a list, and a title-less add takes its id from the link", async () => {
  const { project, graph, clean } = await scratch();
  const added = await run(["add", "https://github.com/Example-Org/Sorting-Lib", "--backlog"], project);
  assert.equal(added.output, "github-example-org-sorting-lib");
  await run(["promote", "github-example-org-sorting-lib"], project);
  await run(["set", "github", "--entity", "BenchmarkA", "--entity", "ModelB", "--tag", "a,b"], project);
  const row = (await openGraph(graph)).get("github-example-org-sorting-lib");
  assert.deepEqual(
    [row?.entities, row?.tags, row?.title],
    [["BenchmarkA", "ModelB"], ["a", "b"], "https://github.com/Example-Org/Sorting-Lib"],
  );
  await clean();
});

test("tag suggest, confirm, and dismiss keep the user's tags and an agent's suggestions apart", async () => {
  const { project, graph, clean } = await scratch();
  await run(["add", "https://example.com/a", "--title", "Alpha", "--tag", "methods"], project);
  await run(["add", "https://example.com/b", "--title", "Beta"], project);
  const tags = async (id: string) => {
    const row = (await openGraph(graph)).get(id);
    return [row?.tags, row?.suggested_tags];
  };

  // The tag comes first, then the rows. A tag the user already holds is not suggested.
  const suggested = await run(["tag", "suggest", "x", "alpha", "beta"], project);
  assert.match(suggested.output, /Alpha {2}#methods \?x\n.*Beta {2}\?x$/);
  await run(["tag", "suggest", "methods", "alpha"], project);
  assert.deepEqual(await tags("alpha"), [["methods"], ["x"]]);

  await run(["tag", "confirm", "x", "alpha"], project);
  assert.deepEqual(await tags("alpha"), [["methods", "x"], []]);
  assert.deepEqual(await tags("beta"), [[], ["x"]]);

  // set --tag also settles a suggestion.
  await run(["tag", "suggest", "y", "beta"], project);
  await run(["set", "beta", "--tag", "y"], project);
  assert.deepEqual(await tags("beta"), [["y"], ["x"]]);

  // No ids: act on every row that has the tag suggested.
  await run(["tag", "suggest", "z", "alpha", "beta"], project);
  await run(["tag", "dismiss", "z"], project);
  assert.deepEqual(
    [await tags("alpha"), await tags("beta")],
    [
      [["methods", "x"], []],
      [["y"], ["x"]],
    ],
  );
  await run(["tag", "confirm", "x"], project);
  assert.deepEqual(await tags("beta"), [["y", "x"], []]);

  assert.equal((await run(["tag", "bogus", "x", "alpha"], project)).code, 2);
  assert.equal((await run(["tag", "suggest", "x"], project)).code, 2);
  assert.equal((await run(["tag", "confirm", "x", "nope"], project)).code, 4);
  await clean();
});

test("suggested tags do not count as tags for list or show", async () => {
  const { project, clean } = await scratch();
  await run(["add", "https://example.com/a", "--title", "Alpha"], project);
  await run(["tag", "suggest", "maybe", "alpha"], project);
  assert.equal((await run(["list", "--tag", "maybe"], project)).output, "");
  assert.equal((await run(["show", "maybe"], project)).code, 4);
  await clean();
});

test("the overview is its own body section: set, replace, and remove keep note and abstract", async () => {
  const { project, graph, clean } = await scratch();
  await writeFile(
    path.join(graph, "items", "paper.md"),
    "---\ntitle: A Paper\nlinks: [https://example.com/paper]\n---\n\nMy note.\n\n## Abstract\n\nThe  abstract.\n",
  );
  const read = async () => (await openGraph(graph)).get("paper");

  await run(["set", "paper", "--overview", "Short summary."], project);
  let row = await read();
  assert.equal(row?.overview, "Short summary.");
  assert.equal(row?.note, "My note.");
  assert.equal(
    await readFile(path.join(graph, "items", "paper.md"), "utf8"),
    "---\ntitle: A Paper\nlinks: [https://example.com/paper]\n---\n\nMy note.\n\n## Overview\n\nShort summary.\n\n## Abstract\n\nThe  abstract.\n",
  );

  await run(["set", "paper", "--overview", "Second take.\n\n### Detail\n\nMore."], project);
  row = await read();
  assert.equal(row?.overview, "Second take.\n\n### Detail\n\nMore.");
  assert.match(row?.body ?? "", /## Abstract\n\nThe {2}abstract\.\n$/);

  // Changing only the note leaves the overview alone, and the reverse.
  await run(["set", "paper", "--note", "Edited."], project);
  assert.deepEqual(
    [(await read())?.note, (await read())?.overview],
    ["Edited.", "Second take.\n\n### Detail\n\nMore."],
  );

  await run(["set", "paper", "--overview", ""], project);
  row = await read();
  assert.deepEqual([row?.overview, row?.note, row?.body], ["", "Edited.", "## Abstract\n\nThe  abstract.\n"]);
  await clean();
});

test("the abstract is its own body section, written last as the platform writes it, beside the overview", async () => {
  const { project, graph, clean } = await scratch();
  const file = path.join(graph, "items", "paper.md");
  const head = "---\ntitle: A Paper\nlinks: [https://example.com/paper]\n---\n";
  await writeFile(file, `${head}\nMy note.\n`);
  const read = async () => (await openGraph(graph)).get("paper");

  // A new abstract goes after the rest of the body, which is where the platform's fetcher appends it.
  await run(["set", "paper", "--abstract", "We study damping."], project);
  assert.equal(await readFile(file, "utf8"), `${head}\nMy note.\n\n## Abstract\n\nWe study damping.\n`);

  // The overview goes first, so the two sections never mix, and each reads back alone.
  await run(["set", "paper", "--overview", "Why damping matters."], project);
  assert.equal(
    await readFile(file, "utf8"),
    `${head}\nMy note.\n\n## Overview\n\nWhy damping matters.\n\n## Abstract\n\nWe study damping.\n`,
  );
  let row = await read();
  assert.deepEqual([row?.abstract, row?.overview], ["We study damping.", "Why damping matters."]);

  // `show` lists the paper's abstract first and says the overview is AI-written.
  const shown = (await run(["show", "paper"], project)).output;
  assert.ok(
    shown.indexOf("## Abstract\nWe study damping.") <
      shown.indexOf("## Overview (AI-generated)\nWhy damping"),
  );

  // Replacing one leaves the other, the note and the bytes around them alone.
  await run(["set", "paper", "--abstract", "Revised abstract."], project);
  row = await read();
  assert.deepEqual(
    [row?.abstract, row?.overview, row?.note],
    ["Revised abstract.", "Why damping matters.", "My note."],
  );
  await run(["set", "paper", "--abstract", ""], project);
  row = await read();
  assert.deepEqual([row?.abstract, row?.overview], ["", "Why damping matters."]);

  // A row as the platform writes it (abstract appended after the body) reads the same.
  await writeFile(file, `${head}\nMy note.\n\n## Related\n\nSee also.\n\n## Abstract\n\nFrom OpenAlex.\n`);
  row = await read();
  assert.deepEqual([row?.abstract, row?.overview, row?.note], ["From OpenAlex.", "", "My note."]);
  await clean();
});

test("upsert can store an abstract, and a repeat leaves the files as they were", async () => {
  const { project, graph, clean } = await scratch();
  const file = path.join(project, "rows.json");
  await writeFile(
    file,
    JSON.stringify([{ title: "Gamma", links: ["https://example.com/g"], abstract: "The real abstract." }]),
  );
  await run(["upsert", "--json", file], project);
  const before = await snapshot(graph);
  await run(["upsert", "--json", file], project);
  assert.deepEqual(await snapshot(graph), before);
  assert.equal((await openGraph(graph)).get("gamma")?.abstract, "The real abstract.");
  await clean();
});

test("upsert carries suggested tags and an overview, and a new row can start with one", async () => {
  const { project, graph, clean } = await scratch();
  const file = path.join(project, "rows.json");
  await writeFile(
    file,
    JSON.stringify([
      { title: "Beta", links: ["https://example.com/b"], suggested_tags: ["s"], overview: "Sum." },
    ]),
  );
  await run(["upsert", "--json", file], project);
  const before = await snapshot(graph);
  await run(["upsert", "--json", file], project);
  assert.deepEqual(await snapshot(graph), before);
  const row = (await openGraph(graph)).get("beta");
  assert.deepEqual([row?.suggested_tags, row?.overview], [["s"], "Sum."]);
  await clean();
});

test("init puts a graph under .lilac/graphs by default, and --dir puts it anywhere", async () => {
  const project = await mkdtemp(path.join(tmpdir(), "lilac-graph-"));
  assert.deepEqual(await run(["init", "reading"], project), {
    code: 0,
    output: "Created graph .lilac/graphs/reading",
  });
  assert.deepEqual(await run(["init", "papers", "--dir", "notes/papers"], project), {
    code: 0,
    output: "Created graph notes/papers",
  });
  assert.equal((await openGraph(path.join(project, "notes", "papers"))).config.name, "papers");

  // Two graphs now: the default one is found by name, the other by folder.
  assert.equal(await resolveGraph(project, "reading"), path.join(project, ".lilac", "graphs", "reading"));
  assert.equal(await resolveGraph(project, "notes/papers"), path.join(project, "notes", "papers"));
  const added = await run(
    ["add", "https://example.com/a", "--title", "A", "--graph", "notes/papers", "--no-link"],
    project,
  );
  assert.equal(added.output, "a");
  assert.deepEqual(await readdir(path.join(project, "notes", "papers", "items")), ["a.md"]);
  assert.deepEqual(await readdir(path.join(project, ".lilac", "graphs", "reading", "items")), []);
  await rm(project, { recursive: true });
});

test("add links the new row, takes --entity and --relate, and --no-link skips the scan", async () => {
  const { project, graph, clean } = await scratch();
  try {
    await run(["add", "https://example.com/a", "--title", "Alpha Paper"], project);
    const linked = await run(
      ["add", "https://example.com/b", "--title", "Beta Paper", "--entity", "X,Y", "--relate", "alpha"],
      project,
    );
    assert.match(linked.output, /cites 0/);
    assert.doesNotMatch(linked.output, /missing entities/);
    const first = await run(["add", "https://example.com/c", "--title", "Gamma Paper", "--no-link"], project);
    assert.doesNotMatch(first.output, /cites/);
    const rows = await readdir(path.join(graph, "items"));
    const beta = await readFile(
      path.join(graph, "items", rows.find((f) => f.includes("beta")) ?? ""),
      "utf8",
    );
    assert.match(beta, /entities: \[X, Y\]/);
    assert.match(beta, /related:/);
  } finally {
    await clean();
  }
});

test("add tells the agent what is still missing; upsert links new rows", async () => {
  const { project, clean } = await scratch();
  try {
    const bare = await run(["add", "https://example.com/a", "--title", "Alpha Paper"], project);
    assert.match(bare.output, /missing entities, related/);
    const file = path.join(project, "rows.json");
    await writeFile(file, JSON.stringify([{ title: "Delta Paper", links: ["https://example.com/d"] }]));
    const up = await run(["upsert", "--json", file], project);
    assert.match(up.output, /cites 0/);
    assert.match(up.output, /1 added, 0 updated/);
  } finally {
    await clean();
  }
});

test("review columns are read, shown, kept through edits, and human-edited text is not overwritten", async () => {
  const { project, graph, clean } = await scratch();
  try {
    await writeFile(
      path.join(graph, "items", "paper.md"),
      [
        "---",
        "title: Paper",
        "links: [https://example.org/paper]",
        "review: rejected",
        "human_note: Weak baselines.",
        "human_edited: [summary]",
        "ai_original:",
        "  summary: AI text.",
        "---",
        "",
        "## Overview",
        "",
        "Mine.",
        "",
      ].join("\n"),
    );
    const shown = (await run(["show", "paper"], project)).output;
    assert.match(shown, /review: rejected/);
    assert.match(shown, /## Human note \(authoritative\)\nWeak baselines\./);
    assert.match(shown, /## Overview \(rewritten by a person\)\nMine\./);

    // An agent may not replace the person's overview, but may add to other fields.
    const refused = await run(["set", "paper", "--overview", "AI again."], project);
    assert.equal(refused.code, 1);
    assert.match(refused.output, /A person rewrote the overview of paper/);
    assert.equal((await run(["set", "paper", "--overview", "Mine."], project)).code, 0);
    assert.equal((await run(["set", "paper", "--entity", "X"], project)).code, 0);

    // The review columns, including the ai_original map, survive the edit.
    const columns = parse((await readFile(path.join(graph, "items", "paper.md"), "utf8")).split("---")[1]);
    assert.deepEqual(
      [columns.review, columns.human_note, columns.human_edited, columns.ai_original, columns.entities],
      ["rejected", "Weak baselines.", ["summary"], { summary: "AI text." }, ["X"]],
    );
    const item = (await openGraph(graph)).get("paper");
    assert.deepEqual([item?.review, item?.human_edited], ["rejected", ["summary"]]);
  } finally {
    await clean();
  }
});
