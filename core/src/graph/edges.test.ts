import assert from "node:assert/strict";
import { cp, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { parse as parseToml } from "smol-toml";
import { Http } from "../literature/http.js";
import { buildGraph } from "./build.js";
import { runGraphCommand } from "./command.js";
import { fetchMetadata } from "./metadata.js";
import { openGraph } from "./store.js";

/** The fixture: 12 arXiv rows with their reference lists as page text, plus two rows from another field. */
const FIXTURES = path.join(import.meta.dirname, "fixtures");

type Answer = { status?: number; body?: string; type?: string };

/** An `Http` that answers from a table of URL fragments. Anything unlisted is a 404, so nothing leaves the machine. */
function fakeWeb(answers: Record<string, Answer>) {
  const asked: string[] = [];
  const http = new Http(async (url) => {
    asked.push(url);
    const hit = Object.entries(answers).find(([part]) => url.includes(part))?.[1];
    const { status = hit ? 200 : 404, body = "", type = "application/json" } = hit ?? {};
    return { ok: status < 400, status, headers: { get: () => type }, text: async () => body };
  }, {});
  return { http, asked };
}

/** A scratch project with an empty graph `demo`, and a runner whose network is `answers`. */
async function scratch(answers: Record<string, Answer> = {}) {
  const project = await mkdtemp(path.join(tmpdir(), "lilac-edges-"));
  const web = fakeWeb(answers);
  const run = (argv: string[]) =>
    runGraphCommand(argv, project, { http: web.http, gate: () => true, project });
  await run(["init", "demo"]);
  return {
    project,
    run,
    web,
    dir: path.join(project, ".lilac", "graphs", "demo"),
    clean: () => rm(project, { recursive: true }),
  };
}

/** A scratch graph holding the fixture rows and their cached page text, with OpenAlex answered from the fixture. */
async function fixtureClone() {
  const openalex = Object.fromEntries(
    await Promise.all(
      (await readdir(path.join(FIXTURES, "openalex"))).map(async (file) => [
        `/works/${file.slice(0, -5)}`,
        { body: await readFile(path.join(FIXTURES, "openalex", file), "utf8") },
      ]),
    ),
  );
  const clone = await scratch(openalex);
  await cp(path.join(FIXTURES, "items"), path.join(clone.dir, "items"), { recursive: true });
  await cp(path.join(FIXTURES, "text"), path.join(clone.dir, ".cache", "text"), { recursive: true });
  return clone;
}

// Short names for the fixture rows.
const ID = {
  ace: "ace-cap-0-real-world-code-as-policies-in-the-era-of-experien",
  agent: "agent-as-policy-for-robotic-manipulation",
  cap: "cap-x-a-framework-for-benchmarking-and-improving-coding-agen",
  esm: "evolutionary-scale-prediction-of-atomic-level-protein-struct",
  gpt: "has-gpt-6-astra-achieved-embodied-intelligence",
  fold: "highly-accurate-protein-structure-prediction-with-alphafold",
  just: "justrua-a-controlled-study-of-gpt-6-robot-use-agents",
  leash: "leash-stay-safe-in-agentic-robotics",
  libero: "libero-agent-evaluating-general-purpose-agents-for-direct-em",
  on: "on-agentic-manipulation-policies",
  open: "openrua-robot-use-agents-are-zero-shot-visuomotor-policies",
  reflexion: "reflexion-language-agents-with-verbal-reinforcement-learning",
  robosuite: "robosuite-a-modular-simulation-framework-and-benchmark-for-r",
  show: "show-harness-just-a-vlm-agent-can-play-robots",
};

// What nothing in the fixture cites, newest published first.
const FRONTIER = [ID.ace, ID.just, ID.leash, ID.on, ID.open, ID.esm];

const citesOf = async (dir: string) =>
  Object.fromEntries((await openGraph(dir)).list("items").map((item) => [item.id, item.cites]));

test("link --all on the fixture finds the exact citations, from text and from OpenAlex", async () => {
  const { run, dir, web, clean } = await fixtureClone();
  const { code, output } = await run(["link", "--all"]);
  assert.equal(code, 0);

  // 32 edges among the 12 arXiv rows come from the page text (the prototype's count), and the one
  // between the two rows from another field comes from OpenAlex's reference list.
  assert.match(output, /14 rows scanned, 33 edges: openalex only 1, text only 32, both 0/);
  // The two DOI rows have no cached page and the fake web has none: named, never fatal.
  assert.match(output, /skipped text: doi\.org answered 404/);
  assert.deepEqual(await citesOf(dir), {
    [ID.ace]: [ID.agent, ID.cap, ID.gpt],
    [ID.agent]: [ID.reflexion],
    [ID.cap]: [ID.reflexion, ID.robosuite],
    [ID.esm]: [ID.fold],
    [ID.gpt]: [ID.agent, ID.cap, ID.libero, ID.show],
    [ID.fold]: [],
    [ID.just]: [ID.agent, ID.cap, ID.gpt, ID.reflexion, ID.show],
    [ID.leash]: [ID.cap, ID.gpt, ID.robosuite, ID.show],
    [ID.libero]: [ID.cap, ID.robosuite],
    [ID.on]: [ID.agent, ID.cap, ID.gpt, ID.reflexion, ID.robosuite],
    [ID.open]: [ID.agent, ID.cap, ID.show],
    [ID.reflexion]: [],
    [ID.robosuite]: [],
    [ID.show]: [ID.cap, ID.reflexion, ID.robosuite],
  });
  // Each OpenAlex answer is fetched once, then cached.
  assert.equal(web.asked.filter((url) => url.includes("/works/W")).length, 2);
  assert.deepEqual((await readdir(path.join(dir, ".cache", "refs"))).sort(), [
    "W3177828909.json",
    "W4327550249.json",
  ]);
  await clean();
});

test("a row is scanned once; a removed edge stays removed until --force", async () => {
  const { run, dir, clean } = await fixtureClone();
  await run(["link", "--all"]);

  await run(["set", ID.agent, `--cite=-${ID.reflexion}`]);
  const again = await run(["link", "--all"]);
  assert.match(again.output, /agent-as-policy-for-robotic-manipulation: already linked/);
  assert.deepEqual((await citesOf(dir))[ID.agent], []);

  await run(["link", ID.agent, "--force"]);
  assert.deepEqual((await citesOf(dir))[ID.agent], [ID.reflexion]);
  await clean();
});

test("a row that joins the graph is checked against the rows already linked", async () => {
  const { run, dir, clean } = await fixtureClone();
  // Link the newer rows while an older one is archived, then promote it.
  await run(["archive", ID.robosuite]);
  await run(["link", "--all"]);
  assert.deepEqual((await citesOf(dir))[ID.cap], [ID.reflexion]);

  const promoted = await run(["promote", ID.robosuite]);
  assert.equal(promoted.output, `${ID.robosuite}: archive -> items\n  cites 0`);
  const cites = await citesOf(dir);
  assert.deepEqual(
    Object.entries(cites)
      .filter(([, list]) => list.includes(ID.robosuite))
      .map(([id]) => id),
    [ID.cap, ID.leash, ID.libero, ID.on, ID.show],
  );
  await clean();
});

test("buildGraph: a shared entity does not make an edge, and the frontier is newest first", async () => {
  const { run, dir, clean } = await fixtureClone();
  await run(["link", "--all"]);
  // X is shared by two rows, Y is in one, and Z is shared across spellings.
  await run(["set", ID.cap, "--entity", "X,Y"]);
  await run(["set", ID.gpt, "--entity", "X"]);
  await run(["set", ID.just, "--entity", "z"]);
  await run(["set", ID.on, "--entity", "Z"]);
  await run(["set", ID.cap, "--relate", ID.show]);
  await run(["set", ID.show, "--relate", ID.cap]);

  const graph = await openGraph(dir);
  const built = buildGraph(graph.config, graph.list());
  // Y is in one row only. just and on share only an entity, so they get no line. Rows that already cite
  // each other (cap and gpt, cap and show) get no second line: the citation carries X, and the relation
  // between cap and show is dropped as the weaker kind. The entity columns stay on the rows.
  assert.deepEqual(
    built.edges.filter((edge) => edge.kind !== "cites"),
    [],
  );
  assert.deepEqual(graph.get(ID.just)?.entities, ["z"]);
  assert.deepEqual(
    built.edges.find((edge) => edge.kind === "cites" && edge.from === ID.gpt && edge.to === ID.cap),
    { kind: "cites", from: ID.gpt, to: ID.cap, concepts: ["X"] },
  );
  assert.deepEqual(built.frontier, FRONTIER);
  assert.equal(built.items.length, 14);
  assert.ok(built.items.every((item) => item.body === ""));
  await clean();
});

test("buildGraph: one edge per pair, of its strongest kind, and a citation carries the names the pair shares", async () => {
  const { run, dir, clean } = await fixtureClone();
  await run(["link", "--all"]);
  // gpt cites cap, so their shared names ride on the citation.
  await run(["set", ID.gpt, "--entity", "GRPO", "--interface", "MCP"]);
  await run(["set", ID.cap, "--entity", "grpo", "--interface", "MCP"]);
  // esm and reflexion share an interface and an entity, with no citation: the edge is the interface, and the
  // entity name rides on it.
  await run(["set", ID.esm, "--entity", "Rewards", "--interface", "Gym API"]);
  await run(["set", ID.reflexion, "--entity", "rewards", "--interface", "gym api"]);
  // An entity alone makes no edge. A related row is a similar topic, even when the pair also shares an entity.
  await run(["set", ID.fold, "--entity", "Folding"]);
  await run(["set", ID.leash, "--entity", "folding"]);
  await run(["set", ID.ace, "--relate", ID.on, "--entity", "SharedModel"]);
  await run(["set", ID.on, "--entity", "sharedmodel"]);
  // The digest's interface fact counts, split on commas and "and"; a long phrase is prose and does not.
  await run(["set", ID.open, "--digest=- kind: tool\n- interface: A Python API, CLI and mcp"]);
  await run([
    "set",
    ID.just,
    `--digest=- interface: ${"a very long sentence about how it is used ".repeat(3)}`,
  ]);
  await run(["set", ID.robosuite, "--interface", "MCP"]);

  const graph = await openGraph(dir);
  const built = buildGraph(graph.config, graph.list());
  const between = (a: string, b: string) =>
    built.edges.filter((edge) => [edge.from, edge.to].sort().join() === [a, b].sort().join());
  assert.deepEqual(between(ID.gpt, ID.cap), [
    { kind: "cites", from: ID.gpt, to: ID.cap, concepts: ["grpo"], interfaces: ["MCP"] },
  ]);
  assert.deepEqual(between(ID.esm, ID.reflexion), [
    { kind: "interface", from: ID.esm, to: ID.reflexion, concepts: ["Rewards"], interfaces: ["Gym API"] },
  ]);
  assert.deepEqual(between(ID.fold, ID.leash), []);
  assert.deepEqual(between(ID.ace, ID.on), [{ kind: "related", from: ID.ace, to: ID.on }]);
  assert.deepEqual(between(ID.open, ID.cap), [
    { kind: "cites", from: ID.open, to: ID.cap, interfaces: ["MCP"] },
  ]);
  assert.deepEqual(between(ID.open, ID.just), []);
  // MCP is held by four rows here; at seven it is too common to say anything about a pair, so it links nothing.
  await run(["set", ID.show, "--interface", "MCP"]);
  await run(["set", ID.on, "--interface", "MCP"]);
  await run(["set", ID.agent, "--interface", "MCP"]);
  const crowded = await openGraph(dir);
  const after = buildGraph(crowded.config, crowded.list());
  assert.equal(after.edges.filter((edge) => edge.interfaces?.includes("MCP")).length, 0);
  await clean();
});

test("a tag gets the next palette color the first time it is held, and keeps it", async () => {
  const { run, dir, clean } = await fixtureClone();
  await run(["set", ID.cap, "--tag", "alpha"]);
  await run(["set", ID.gpt, "--tag", "beta,alpha"]);
  const file = path.join(dir, "graph.toml");
  const tags = async () => JSON.parse(JSON.stringify(parseToml(await readFile(file, "utf8")).tags)); // plain objects
  assert.deepEqual(await tags(), {
    alpha: { color: "#3d7bff", about: "" },
    beta: { color: "#ff4fd8", about: "" },
  });

  // The user edits a color in graph.toml; a later write keeps it.
  await writeFile(file, (await readFile(file, "utf8")).replace("#3d7bff", "#112233"));
  await run(["set", ID.show, "--tag", "gamma"]);
  assert.deepEqual(await tags(), {
    alpha: { color: "#112233", about: "" },
    beta: { color: "#ff4fd8", about: "" },
    gamma: { color: "#2ee6a6", about: "" },
  });
  await clean();
});

test("tag suggest keeps a reason, confirm and dismiss update graph.toml, and a dismissed name stays out", async () => {
  const { run, dir, clean } = await fixtureClone();
  const reason = "2 rows share the entity X";
  await run(["tag", "suggest", "agents", ID.cap, ID.gpt, "--reason", reason, "--from", "claude"]);
  await run(["tag", "suggest", "misc", ID.fold]);
  assert.deepEqual((await openGraph(dir)).config.suggested, {
    agents: { reason, by: "claude" },
    misc: { reason: "", by: "agent" },
  });
  assert.equal((await run(["tags"])).output, `Suggested:\n?agents  2 rows  ${reason}\n?misc  1 row`);

  await run(["tag", "dismiss", "misc"]);
  const config = (await openGraph(dir)).config;
  assert.deepEqual(config.dismissed, ["misc"]);
  assert.equal("misc" in config.suggested, false);
  const refused = await run(["tag", "suggest", "misc", ID.fold]);
  assert.equal(refused.code, 1);
  assert.match(refused.output, /dismissed.*--force/);
  assert.equal((await run(["tag", "suggest", "misc", ID.fold, "--force"])).code, 0);
  assert.deepEqual((await openGraph(dir)).config.dismissed, []);

  // Confirm under another name: the rows get that tag, the suggestion and its reason go, the tag gets a color.
  await run(["tag", "confirm", "agents", "--as", "agent-methods"]);
  const after = (await openGraph(dir)).config;
  assert.deepEqual(Object.keys(after.suggested), ["misc"]);
  assert.deepEqual(after.tags, { "agent-methods": { color: "#3d7bff", about: "" } });
  assert.deepEqual((await openGraph(dir)).get(ID.cap)?.tags, ["agent-methods"]);
  assert.equal((await run(["tags"])).output, "#agent-methods  2 rows\n\nSuggested:\n?misc  1 row");
  await clean();
});

test("frontier, entities, export, and set --meta read and write what the rows hold", async () => {
  const { run, dir, project, clean } = await fixtureClone();
  await run(["link", "--all"]);
  await run(["set", ID.cap, "--entity", "X"]);
  await run(["set", ID.gpt, "--entity", "X,Y"]);
  assert.equal((await run(["entities"])).output, "2  X\n1  Y");
  assert.deepEqual(JSON.parse((await run(["frontier", "--json"])).output), FRONTIER);

  await run(["set", ID.cap, "--meta", "topic=Benchmarks", "--meta", "tmp=a=b"]);
  await run(["set", ID.cap, "--meta=-tmp"]);
  assert.deepEqual((await openGraph(dir)).get(ID.cap)?.meta, { topic: "Benchmarks" });
  assert.equal((await run(["set", ID.cap, "--meta", "oops"])).code, 2);

  assert.equal((await run(["export", "-o", "graph.json"])).output, "Wrote graph.json");
  const file = JSON.parse(await readFile(path.join(project, "graph.json"), "utf8"));
  assert.equal(file.v, 1);
  assert.equal(file.name, "demo");
  assert.equal(file.edges.filter((edge: { kind: string }) => edge.kind === "cites").length, 33);
  await clean();
});

const ATOM = `<feed><entry><id>http://arxiv.org/abs/2303.11366v1</id><published>2023-03-20T17:11:22Z</published>
<title>Reflexion: Language Agents</title><summary>An abstract.</summary>
<author><name>Noah Shinn</name></author></entry></feed>`;

const WORK = JSON.stringify({
  id: "https://openalex.org/W9",
  title: "Reflexion: Language Agents",
  publication_date: "2023-03-20",
  referenced_works: ["https://openalex.org/W1", "https://openalex.org/W2"],
  primary_topic: { display_name: "Agents", field: { display_name: "Computer Science" } },
});

test("fetchMetadata: an arXiv link asks arXiv, then OpenAlex by the paper's DOI", async () => {
  const { http, asked } = fakeWeb({
    "export.arxiv.org": { body: ATOM, type: "application/atom+xml" },
    "/works/doi:10.48550/arXiv.2303.11366": { body: WORK },
  });
  const { fields, refs, skipped } = await fetchMetadata("https://arxiv.org/abs/2303.11366", {
    http,
    gate: () => true,
    project: "",
  });
  assert.deepEqual(fields, {
    title: "Reflexion: Language Agents",
    authors: ["Noah Shinn"],
    published: "2023-03-20",
    body: "## Abstract\n\nAn abstract.\n",
    meta: { openalex: "W9", topic: "Agents", field: "Computer Science" },
  });
  assert.deepEqual(refs, ["W1", "W2"]);
  assert.deepEqual(skipped, {});
  assert.equal(asked.length, 2);
});

test("fetchMetadata: a DOI asks OpenAlex, a page gives its title and description, a failure is named", async () => {
  const web = fakeWeb({
    "/works/doi:10.1000/xyz": { body: WORK },
    "example.org/post": {
      type: "text/html",
      body: `<title>Fallback</title><meta property="og:title" content="A post &amp; more"><meta name="description" content="About sorting">`,
    },
  });
  const services = { http: web.http, gate: () => true, project: "" };
  assert.equal((await fetchMetadata("https://doi.org/10.1000/XYZ", services)).fields.meta?.openalex, "W9");

  const page = await fetchMetadata("https://example.org/post", services);
  assert.equal(page.fields.title, "A post & more");
  assert.equal(page.fields.body, "## Abstract\n\nAbout sorting\n");
  assert.deepEqual(page.fields.meta, {});
  assert.equal(page.refs, undefined);

  const missing = await fetchMetadata("https://arxiv.org/abs/1111.2222", services);
  assert.equal(missing.fields.title, undefined);
  assert.deepEqual(Object.keys(missing.skipped), ["arxiv", "openalex"]);
  // A key is sent in the request but never appears in what a failure says.
  assert.doesNotMatch(JSON.stringify(missing.skipped), /api_key/);
});

test("add fetches metadata, caches the reference list, and names a skipped service in its output", async () => {
  const { run, dir, clean } = await scratch({
    "export.arxiv.org": { body: ATOM, type: "application/atom+xml" },
    "/works/doi:10.48550/arXiv.2303.11366": { body: WORK },
  });
  assert.equal(
    (await run(["add", "https://arxiv.org/abs/2303.11366", "--no-link"])).output,
    "reflexion-language-agents",
  );
  const row = (await openGraph(dir)).get("reflexion-language-agents");
  assert.equal(row?.published, "2023-03-20");
  assert.deepEqual(row?.meta, { openalex: "W9", topic: "Agents", field: "Computer Science" });
  assert.match(row?.body ?? "", /## Abstract\n\nAn abstract\./);
  const refs = await readFile(path.join(dir, ".cache", "refs", "W9.json"), "utf8");
  assert.deepEqual(JSON.parse(refs), ["W1", "W2"]);
  // A known link is a no-op.
  const known = await run(["add", "https://arxiv.org/abs/2303.11366v2"]);
  assert.equal(known.output, "reflexion-language-agents (items), already here");

  const missing = await run(["add", "https://example.org/missing", "--no-link"]);
  assert.equal(missing.output, "url-example-org-missing\n  skipped page: example.org answered 404");
  assert.equal((await openGraph(dir)).get("url-example-org-missing")?.title, "https://example.org/missing");
  await clean();
});

test("OpenAlex failing once skips it for the rest of the run, and the row is still linked from text", async () => {
  const { run, dir, clean } = await scratch({
    "/works/W": { status: 429 },
    "arxiv.org/html/2201.00001": {
      type: "text/html",
      body: "<main>References: arXiv:2201.00002v2. Another Study of Sorting Methods</main>",
    },
  });
  await writeFile(
    path.join(dir, "rows.json"),
    JSON.stringify([
      {
        links: ["https://arxiv.org/abs/2201.00001"],
        title: "Newer Study",
        published: "2022-02-01",
        meta: { openalex: "W1" },
      },
      {
        links: ["https://arxiv.org/abs/2201.00002"],
        title: "Older Study",
        published: "2021-02-01",
        meta: { openalex: "W2" },
      },
    ]),
  );
  await run(["upsert", "--json", path.join(dir, "rows.json"), "--no-link"]);
  const { output } = await run(["link", "--all"]);
  assert.match(
    output,
    /newer-study: cites 1 \(openalex 0, text 1\)\n {2}skipped openalex: api\.openalex\.org answered 429/,
  );
  assert.deepEqual((await citesOf(dir))["newer-study"], ["older-study"]);
  // Both rows name OpenAlex as skipped, but only the first asked it.
  assert.equal(output.split("skipped openalex").length, 3);
  await clean();
});
