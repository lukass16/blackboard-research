import assert from "node:assert/strict";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { Http } from "../literature/http.js";
import { controlPlane } from "../remote/api.js";
import { nodeFetch } from "../remote/net.js";
import { type GraphAccount, openGraphs, timelineOf } from "./clones.js";
import { startFakeGraphs } from "./fake-graphs.test-helper.js";
import { GraphError, initGraph, openGraph } from "./store.js";

const FIXTURES = path.join(import.meta.dirname, "fixtures");
const ROW = "highly-accurate-protein-structure-prediction-with-alphafold";
const OTHER = "evolutionary-scale-prediction-of-atomic-level-protein-struct";
const THIRD = "agent-as-policy-for-robotic-manipulation";

/** A scratch project holding the fixture rows as the graph `demo`, and a stand-in for the file watcher. */
async function scratch(options: Parameters<typeof openGraphs>[1] = {}) {
  const root = await mkdtemp(path.join(tmpdir(), "lilac-clones-"));
  const dir = path.join(root, ".lilac", "graphs", "demo");
  await initGraph(dir, "demo");
  await cp(path.join(FIXTURES, "items"), path.join(dir, "items"), { recursive: true });
  let touch: (relative: string) => void = () => {};
  const clones = openGraphs({ root, onPathChange: (listener) => (touch = listener) }, options);
  return {
    root,
    dir,
    clones,
    touch: (relative: string) => touch(relative),
    clean: () => rm(root, { recursive: true }),
  };
}

test("list names each clone with its row counts, and read builds the graph", async () => {
  const { clones, clean } = await scratch();
  // All 14 rows entered on one day, so the newest is that day and the picture has one full span.
  const [demo] = await clones.list();
  assert.deepEqual(
    { ...demo, timeline: undefined },
    { name: "demo", items: 14, backlog: 0, about: "", newest: "2026-11-24", timeline: undefined },
  );
  assert.deepEqual(demo?.timeline, [14, ...new Array(15).fill(0)]);
  const graph = await clones.read("demo");
  assert.equal(graph.items.length, 14);
  assert.equal(graph.frontier.length, 14);
  await clean();
});

test("a name is one folder under graphs/, never a path", async () => {
  const { clones, clean } = await scratch();
  for (const name of ["missing", "../graphs/demo", "demo/items"])
    await assert.rejects(clones.read(name), (error) => error instanceof GraphError && error.code === 4);
  await clean();
});

test("update writes the read mark to the row file and drops a citation", async () => {
  const { clones, dir, clean } = await scratch();
  // The fixture's citations come from `link`; write one the way an agent would.
  const linked = await clones.update("demo", OTHER, { cites: [ROW] });
  assert.deepEqual(linked.edges, [{ kind: "cites", from: OTHER, to: ROW }]);

  const read = await clones.update("demo", ROW, { read: true });
  assert.equal(read.items.find((item) => item.id === ROW)?.read, true);
  assert.match(await readFile(path.join(dir, "items", `${ROW}.md`), "utf8"), /^read: true$/m);

  const cut = await clones.update("demo", OTHER, { cites: [] });
  assert.deepEqual(cut.edges, []);
  // A field the patch leaves out stays as it was.
  assert.equal(cut.items.find((item) => item.id === ROW)?.read, true);
  await clean();
});

test("move archives a row out of the graph and keeps its file", async () => {
  const { clones, dir, clean } = await scratch();
  const graph = await clones.move("demo", OTHER, "archive");
  assert.equal(graph.items.length, 13);
  assert.ok((await readFile(path.join(dir, "archive", `${OTHER}.md`), "utf8")).includes("title:"));
  await assert.rejects(clones.move("demo", ROW, "elsewhere" as never));
  await clean();
});

test("a row file changing reports the graph once, and the clone's cache does not", async () => {
  const { clones, touch, clean } = await scratch();
  const changed: string[] = [];
  clones.onChange((name) => changed.push(name));
  touch(path.join(".lilac", "graphs", "demo", ".cache", "text", "x.txt"));
  touch(path.join(".lilac", "graphs", "demo", ".sync.json"));
  touch(path.join("notes", "a.md"));
  touch(path.join(".lilac", "graphs", "demo", "items", "a.md"));
  touch(path.join(".lilac", "graphs", "demo", "items", "b.md"));
  await new Promise((resolve) => setTimeout(resolve, 250));
  assert.deepEqual(changed, ["demo"]);
  clones.close();
  await clean();
});

test("signed in, a synced clone follows its edits to the database; an unsynced one waits for a first push", async () => {
  const server = await startFakeGraphs();
  const remote = controlPlane({ server: server.origin, token: "token-test", fetch: nodeFetch });
  const account = async (): Promise<GraphAccount> => ({ server: server.origin, remote });
  const { clones, dir, touch, clean } = await scratch({
    account,
    syncDelayMs: 20,
    onError: (error) => assert.fail(String(error)),
  });
  const quiet = () => new Promise((resolve) => setTimeout(resolve, 200));
  const posts = () => server.requests.filter((request) => request.method === "POST").length;

  // Never pushed: the app does not create the graph in the database by itself.
  touch(path.join(".lilac", "graphs", "demo", "items", "a.md"));
  await quiet();
  assert.equal(posts(), 0);

  // The first push is the user's (here through the request the app also offers) and links the clone.
  assert.match(await clones.sync("demo"), /pushed 14 rows/);
  const pushed = posts();

  // From then on a read-mark edit goes up five seconds (here 20 ms) after the last change.
  await clones.update("demo", ROW, { read: true });
  touch(path.join(".lilac", "graphs", "demo", "items", `${ROW}.md`));
  await quiet();
  assert.equal(posts(), pushed + 1);
  assert.match(await readFile(path.join(dir, ".sync.json"), "utf8"), /"rev": 2/);

  clones.close();
  await server.close();
  await clean();
});

test("syncing without an account says how to sign in", async () => {
  const { clones, clean } = await scratch({ account: async () => undefined });
  await assert.rejects(clones.sync("demo"), /lilac login/);
  await clean();
});

test("detach deletes the artefact file, and a synced clone sends the deletion; the PDF opens from the cache", async () => {
  const server = await startFakeGraphs();
  const remote = controlPlane({ server: server.origin, token: "token-test", fetch: nodeFetch });
  const account = async (): Promise<GraphAccount> => ({ server: server.origin, remote });
  const { clones, root, dir, touch, clean } = await scratch({
    account,
    syncDelayMs: 20,
    onError: (error) => assert.fail(String(error)),
  });
  const quiet = () => new Promise((resolve) => setTimeout(resolve, 200));

  await (await openGraph(dir)).setArtefact(ROW, "<html><body><p>Hello</p></body></html>");
  await clones.sync("demo");
  assert.ok(server.file("demo", ROW, "artefact"));
  assert.equal((await clones.read("demo")).items.find((item) => item.id === ROW)?.pdf, undefined);

  // A source PDF added elsewhere shows on the row after a sync, and opens as a project file.
  server.putFile("demo", ROW, "pdf", "%PDF-1.7\nsource");
  await clones.sync("demo");
  assert.equal((await clones.read("demo")).items.find((item) => item.id === ROW)?.pdf, true);
  const opened = await clones.pdf("demo", ROW);
  assert.equal(opened, path.join(".lilac", "graphs", "demo", ".cache", "pdfs", `${ROW}.pdf`));
  assert.equal(await readFile(path.join(root, opened), "utf8"), "%PDF-1.7\nsource");

  const graph = await clones.detach("demo", ROW);
  assert.equal(graph.items.find((item) => item.id === ROW)?.artefact, undefined);
  touch(path.join(".lilac", "graphs", "demo", "artefacts", `${ROW}.html`));
  await quiet();
  assert.equal(server.file("demo", ROW, "artefact"), undefined);
  assert.ok(server.file("demo", ROW, "pdf"));

  clones.close();
  await server.close();
  await clean();
});

test("opening a PDF without an account says how to sign in", async () => {
  const { clones, clean } = await scratch();
  await assert.rejects(clones.pdf("demo", ROW), /lilac login/);
  await clean();
});

test("addPdf: a project PDF becomes a paper row with its PDF and the artefact beside it, once", async () => {
  const server = await startFakeGraphs();
  const remote = controlPlane({ server: server.origin, token: "token-test", fetch: nodeFetch });
  const account = async (): Promise<GraphAccount> => ({ server: server.origin, remote });
  const { clones, root, clean } = await scratch({ account });

  // Only a graph that synced before takes new rows.
  await writeFile(path.join(root, "notes.pdf"), "%PDF-1.7\nmy notes");
  await writeFile(path.join(root, "notes.html"), "<html><body><p>Converted notes</p></body></html>");
  await assert.rejects(clones.addPdf("notes.pdf"), /No synced Knowledge graph/);
  await clones.sync("demo");

  const added = await clones.addPdf("notes.pdf");
  assert.ok(!("choose" in added));
  assert.equal(added.name, "demo");
  assert.equal(server.graph("demo")?.rows.get(added.id)?.columns.kind, "paper");
  assert.equal(server.file("demo", added.id, "pdf")?.toString(), "%PDF-1.7\nmy notes");
  assert.match(server.file("demo", added.id, "artefact")?.toString() ?? "", /Converted notes/);

  // Adding the same PDF again finds its row.
  const rows = server.graph("demo")?.rows.size;
  assert.deepEqual(await clones.addPdf("notes.pdf"), added);
  assert.equal(server.graph("demo")?.rows.size, rows);

  clones.close();
  await server.close();
  await clean();
});

test("addPdf: a row's own PDF is that row, an arXiv-named file links its id, and several graphs ask which", async () => {
  const server = await startFakeGraphs();
  const remote = controlPlane({ server: server.origin, token: "token-test", fetch: nodeFetch });
  const account = async (): Promise<GraphAccount> => ({ server: server.origin, remote });
  const { clones, root, clean } = await scratch({ account });
  await clones.sync("demo");

  assert.deepEqual(
    await clones.addPdf(path.join(".lilac", "graphs", "demo", ".cache", "pdfs", `${ROW}.pdf`)),
    {
      name: "demo",
      id: ROW,
    },
  );

  await writeFile(path.join(root, "2006.11239v2.pdf"), "%PDF-1.7\ndiffusion");
  const arxiv = await clones.addPdf("2006.11239v2.pdf");
  assert.ok(!("choose" in arxiv));
  assert.deepEqual(server.graph("demo")?.rows.get(arxiv.id)?.columns.links, ["arxiv:2006.11239"]);

  await initGraph(path.join(root, ".lilac", "graphs", "second"), "second");
  await clones.sync("second");
  assert.deepEqual(await clones.addPdf("2006.11239v2.pdf"), { choose: ["demo", "second"] });
  await assert.rejects(clones.addPdf("../outside.pdf", "demo"), /Outside the project/);

  clones.close();
  await server.close();
  await clean();
});

test("adding a PDF without an account says how to sign in", async () => {
  const { clones, dir, clean } = await scratch({ account: async () => undefined });
  await writeFile(path.join(dir, ".sync.json"), "{}");
  await assert.rejects(clones.addPdf("notes.pdf", "demo"), /lilac login/);
  await clean();
});

test("personal graphs are listed next to the project's, and read by their own ref", async () => {
  const world = await scratch();
  const personalDir = await mkdtemp(path.join(tmpdir(), "lilac-personal-"));
  try {
    await initGraph(path.join(personalDir, "mine"), "mine");
    const clones = openGraphs({ root: world.root, onPathChange: () => {} }, { personalDir });
    assert.deepEqual(
      (await clones.list()).map((graph) => graph.name),
      ["demo", "personal:mine"],
    );
    assert.equal((await clones.read("personal:mine")).name, "mine");
    await assert.rejects(() => clones.read("personal:../demo"), GraphError);
    clones.close();
  } finally {
    await rm(personalDir, { recursive: true });
    await world.clean();
  }
});

test("the line about a graph is kept in graph.toml and listed, and a bad one is refused", async () => {
  const { clones, dir, clean } = await scratch();
  const set = await clones.about("demo", "  Protein structure prediction papers  ");
  assert.equal(set.about, "Protein structure prediction papers");
  assert.equal(set.items, 14);
  assert.match(
    await readFile(path.join(dir, "graph.toml"), "utf8"),
    /^about = "Protein structure prediction papers"$/m,
  );
  assert.equal((await clones.list())[0]?.about, "Protein structure prediction papers");
  // A tag added later keeps the line.
  await (await openGraph(dir)).editConfig((config) => {
    config.dismissed.push("x");
  });
  assert.equal((await openGraph(dir)).config.about, "Protein structure prediction papers");
  for (const bad of ["two\nlines", "x".repeat(161)])
    await assert.rejects(
      clones.about("demo", bad),
      (error) => error instanceof GraphError && error.code === 2,
    );
  assert.equal((await clones.about("demo", "")).about, "");
  assert.doesNotMatch(await readFile(path.join(dir, "graph.toml"), "utf8"), /about/);
  await clean();
});

test("a graph is made empty, as the project's or the user's, and a bad or taken name is refused", async () => {
  const world = await scratch();
  const personalDir = await mkdtemp(path.join(tmpdir(), "lilac-personal-"));
  try {
    const changed: string[] = [];
    const clones = openGraphs({ root: world.root, onPathChange: () => {} }, { personalDir });
    clones.onChange((name) => changed.push(name));
    assert.deepEqual(await clones.create("methods"), {
      name: "methods",
      items: 0,
      backlog: 0,
      about: "",
      newest: undefined,
      timeline: [],
    });
    assert.equal((await clones.create("mine", true)).name, "personal:mine");
    assert.deepEqual(changed, ["methods", "personal:mine"]);
    assert.deepEqual(
      (await clones.list()).map((graph) => graph.name),
      ["demo", "methods", "personal:mine"],
    );
    for (const name of ["Bad Name", "../x", "", "a".repeat(41)])
      await assert.rejects(clones.create(name), /lowercase letters/);
    await assert.rejects(clones.create("methods"), /already a graph/);
    clones.close();
  } finally {
    await rm(personalDir, { recursive: true });
    await world.clean();
  }
});

test("the timeline counts rows in equal spans from the oldest to the newest", () => {
  assert.deepEqual(timelineOf([]), []);
  assert.deepEqual(timelineOf(["2026-01-01", "2026-01-01"]), [2, ...new Array(15).fill(0)]);
  const bins = timelineOf(["2026-01-01", "2026-01-02", "2026-01-31"]);
  assert.equal(bins.length, 16);
  assert.equal(bins[0], 2);
  assert.equal(bins[15], 1);
});

test("addFiles: dropped files become rows, a repeat sends nothing, and the file comes back whole", async () => {
  const server = await startFakeGraphs();
  const remote = controlPlane({ server: server.origin, token: "token-test", fetch: nodeFetch });
  const { clones, root, clean } = await scratch({ account: async () => ({ server: server.origin, remote }) });
  const file = (name: string, text: string) => ({ name, bytes: new TextEncoder().encode(text) });

  // The first push is the user's call, so a clone that never synced refuses.
  await assert.rejects(clones.addFiles("demo", [file("a.md", "# A")]), /never synced/);
  await clones.sync("demo");

  const drop = [
    file("notes/a.md", "# Alpha\n\nThe grant is forty thousand euros."),
    file("empty.txt", ""),
    file("b.txt", "bee"),
  ];
  assert.deepEqual(await clones.addFiles("demo", drop), {
    added: 2,
    changed: 0,
    unchanged: 0,
    failed: [{ name: "empty.txt", error: "It is empty." }],
  });
  const row = (await clones.read("demo")).items.find((item) => item.id === "a");
  assert.deepEqual(row?.original, { path: "a.md", type: "text/markdown", bytes: 43 });

  // The same files again are not sent.
  const puts = () => server.requests.filter((request) => request.method === "PUT").length;
  const before = puts();
  assert.equal((await clones.addFiles("demo", drop)).unchanged, 2);
  assert.equal(puts(), before);
  assert.equal((await clones.addFiles("demo", [file("b.txt", "bee, changed")])).changed, 1);

  const opened = await clones.original("demo", "a");
  assert.match(opened, /^\.lilac\/graphs\/demo\/\.cache\/originals\/a\/a\.md$/);
  assert.match(await readFile(path.join(root, opened), "utf8"), /forty thousand euros/);
  await assert.rejects(clones.original("demo", ROW), /is not a file/);

  clones.close();
  await server.close();
  await clean();
});

test("links the platform found by itself are drawn like any other link", async () => {
  const { clones, dir, clean } = await scratch();
  const file = path.join(dir, "items", `${OTHER}.md`);
  const text = await readFile(file, "utf8");
  // `auto_cites` and `auto_related` are written by the platform, never by the app.
  await writeFile(
    file,
    text.replace("---\n", `---\nauto_cites: [${ROW}]\nauto_related: [${ROW}, ${THIRD}]\n`),
  );
  const graph = await clones.read("demo");
  assert.deepEqual(
    graph.edges.filter((edge) => !edge.concepts),
    [
      // A similar topic is dropped for a pair a citation already joins.
      { kind: "related", from: THIRD, to: OTHER, auto: true },
      { kind: "cites", from: OTHER, to: ROW, auto: true },
    ],
  );
  // Editing the row through the app leaves the platform's columns as they were.
  await clones.update("demo", OTHER, { read: true });
  assert.match(await readFile(file, "utf8"), /auto_cites: \[/);
  await clean();
});

test("syncAll scans the papers never linked, and a second run leaves the scanned ones alone", async () => {
  const asked: string[] = [];
  const http = new Http(
    async (url) => {
      asked.push(url);
      return { ok: false, status: 404, text: async () => "" };
    },
    {},
    async () => {},
  );
  const { clones, dir, clean } = await scratch({ http });
  await cp(path.join(FIXTURES, "text"), path.join(dir, ".cache", "text"), { recursive: true });
  await clones.syncAll();
  const linked = (await openGraph(dir)).list("items").filter((row) => row.linked);
  assert.equal(linked.length, 12);
  assert.ok((await clones.read("demo")).edges.some((edge) => edge.kind === "cites"));

  // The two rows from another field have no page text here, so they are tried again; the rest are not.
  asked.length = 0;
  await clones.syncAll();
  assert.ok(asked.length > 0 && asked.every((url) => !url.includes("arxiv.org")));
  await clean();
});

test("the graph key's account graphs are listed after the local ones, and opening one clones it", async () => {
  const server = await startFakeGraphs();
  const remote = controlPlane({ server: server.origin, token: "token-test", fetch: nodeFetch });
  const origin = await scratch({ account: async () => ({ server: server.origin, remote }) });
  await origin.clones.sync("demo");
  const key = async () => ({
    server: server.origin,
    remote: {
      ...remote,
      graphs: async () => [{ name: "demo", rev: 1, rowCount: 14, updatedAt: "", about: "From the account" }],
    },
  });
  const root = await mkdtemp(path.join(tmpdir(), "lilac-keyed-"));
  try {
    // Without a key nothing is added; with one, the account's graph shows as remote.
    const bare = openGraphs({ root, onPathChange: () => {} });
    assert.deepEqual(await bare.list(), []);
    const clones = openGraphs({ root, onPathChange: () => {} }, { keyed: key });
    const [listed] = await clones.list();
    assert.deepEqual([listed.name, listed.items, listed.remote], ["demo", 14, true]);
    assert.equal((await clones.read("demo")).items.length, 14);
    // Now it is on disk, so it is a plain local graph.
    assert.equal((await clones.list())[0].remote, undefined);
    clones.close();
    bare.close();
  } finally {
    await rm(root, { recursive: true });
    origin.clones.close();
    await server.close();
    await origin.clean();
  }
});
