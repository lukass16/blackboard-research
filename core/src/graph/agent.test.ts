import assert from "node:assert/strict";
import { cp, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { Http } from "../literature/http.js";
import { replyToMcp } from "../research/mcp.js";
import { openGraphs } from "./clones.js";
import { callGraphTool, GRAPH_TOOLS } from "./mcp.js";
import { agentGraphHandlers } from "./rpc.js";
import { initGraph, openGraph } from "./store.js";

const FIXTURES = path.join(import.meta.dirname, "fixtures");
const ROW = "highly-accurate-protein-structure-prediction-with-alphafold";
const OTHER = "evolutionary-scale-prediction-of-atomic-level-protein-struct";

/** A scratch project with the fixture rows as `demo` (one tagged, one citing another) and an empty `other`. */
async function scratch() {
  const root = await mkdtemp(path.join(tmpdir(), "lilac-agent-graph-"));
  for (const name of ["demo", "other"]) await initGraph(path.join(root, ".lilac", "graphs", name), name);
  const dir = path.join(root, ".lilac", "graphs", "demo");
  await cp(path.join(FIXTURES, "items"), path.join(dir, "items"), { recursive: true });
  const demo = await openGraph(dir);
  await demo.update(ROW, { tags: ["proteins"], cites: [OTHER] });
  const graphs = openGraphs({ root, onPathChange: () => {} });
  // Every fetch fails, so `add` never reaches the network and the link becomes the title.
  const offline = new Http(async () => {
    throw new Error("offline");
  }, {});
  const shown: unknown[][] = [];
  const handlers = agentGraphHandlers(
    root,
    graphs,
    async (agent) => (agent === "Reader" ? ["demo"] : []),
    { http: offline, gate: () => true, project: root },
    (...posted) => shown.push(posted),
  );
  return { handlers, shown, demo, dir, clean: () => rm(root, { recursive: true }) };
}

test("the map shows groups, links and the frontier, and folds older rows into a count", async () => {
  const { handlers, clean } = await scratch();
  const { text } = await handlers["graphs/map"]({ agent: "Reader" });
  assert.match(text, /demo: 14 rows in 2 groups/);
  assert.match(text, /## proteins \(1\)\n {2}\[ \] 2021-07-15 highly-accurate\S+ +.*\| cites evolutionary/);
  assert.match(text, /## \(untagged\) \(13\)/);
  // The cited row is no longer on the frontier; the rest are.
  assert.doesNotMatch(text, new RegExp(`${OTHER}.*\\*frontier`));
  assert.match(text, /\*frontier/);

  const tight = await handlers["graphs/map"]({ agent: "Reader", budget: 120 });
  assert.match(tight.text, /\.\.\. \d+ older rows/);
  assert.match(
    (await handlers["graphs/map"]({ agent: "Reader", tag: "proteins" })).text,
    /1 rows in 1 groups/,
  );
  await clean();
});

test("an agent reads only its own graphs, and a refusal lists them", async () => {
  const { handlers, clean } = await scratch();
  const query = await handlers["graphs/query"]({ agent: "Reader", question: "protein structure" });
  assert.match(query.text, /alphafold/);
  assert.match((await handlers["graphs/row"]({ agent: "Reader", id: ROW })).text, /^Highly accurate/);

  await assert.rejects(
    handlers["graphs/map"]({ agent: "Reader", graph: "other" }),
    /other is not one of your graphs. You may use: demo\./,
  );
  await assert.rejects(handlers["graphs/map"]({ agent: "Reader", graph: "../demo" }), /not a path/);
  await assert.rejects(handlers["graphs/map"]({ agent: "Nobody" }), /Name the graph. You may use: none/);
  assert.deepEqual(await handlers["graphs/assigned"]({ agent: "Reader" }), [
    { name: "demo", groups: ["proteins"] },
  ]);
  await clean();
});

test("an agent's writes add facts to its own graph and never reach the user's note, tags or marks", async () => {
  const { handlers, demo, dir, clean } = await scratch();
  await demo.update(ROW, { note: "mine", tags: ["proteins"] });
  const url = "https://example.org/post";

  const added = await handlers["graphs/add"]({
    agent: "Reader",
    url,
    entities: ["AlphaFold"],
    related: [ROW],
    backlog: true,
  });
  const id = added.text.split("\n")[0] ?? "";
  const row = (await openGraph(dir)).get(id);
  assert.deepEqual(
    [row?.list, row?.from, row?.entities, row?.related, row?.note, row?.tags],
    ["backlog", "Reader", ["AlphaFold"], [ROW], "", []],
  );
  assert.match((await handlers["graphs/add"]({ agent: "Reader", url })).text, /already here/);

  await handlers["graphs/annotate"]({
    agent: "Reader",
    id: ROW,
    entities: ["structure"],
    abstract: "The real abstract.",
    suggestTag: "folding",
    reason: "Both rows cite each other.",
  });
  const annotated = (await openGraph(dir)).get(ROW);
  assert.deepEqual(
    [annotated?.entities, annotated?.abstract, annotated?.suggested_tags, annotated?.tags, annotated?.note],
    [["structure"], "The real abstract.", ["folding"], ["proteins"], "mine"],
  );

  // Removing what the user set, writing nothing, or touching another graph is refused.
  await assert.rejects(
    handlers["graphs/annotate"]({ agent: "Reader", id: ROW, entities: ["-structure"] }),
    /only adds/,
  );
  await assert.rejects(handlers["graphs/annotate"]({ agent: "Reader", id: ROW }), /Nothing to change/);
  await assert.rejects(
    handlers["graphs/add"]({ agent: "Reader", graph: "other", url }),
    /not one of your graphs/,
  );
  await clean();
});

test("an agent writes a row's digest, the row file keeps it as sent, and read_graph_row returns it", async () => {
  const { handlers, demo, dir, clean } = await scratch();
  await demo.update(ROW, { note: "mine", tags: ["proteins"] });
  const digest = [
    "- kind: study",
    "- gist: Predicts protein structures with near-lab accuracy.",
    "",
    "### Findings",
    "",
    "| finding | evidence | condition |",
    "| --- | --- | --- |",
    "| Accurate | 92.4 GDT | CASP14 |",
  ].join("\n");

  await handlers["graphs/annotate"]({ agent: "Reader", id: ROW, digest });
  const written = (await openGraph(dir)).get(ROW);
  // The digest is its own section; the user's note, tags and the rest of the body stay.
  assert.deepEqual([written?.digest, written?.note, written?.tags], [digest, "mine", ["proteins"]]);
  assert.match(
    await readFile(path.join(dir, "items", `${ROW}.md`), "utf8"),
    /\n## Digest\n\n- kind: study\n/,
  );
  assert.match((await handlers["graphs/row"]({ agent: "Reader", id: ROW })).text, /## Digest\n- kind: study/);

  // A second digest replaces the first; an empty one removes it.
  await handlers["graphs/annotate"]({ agent: "Reader", id: ROW, digest: "- kind: doc\n- gist: New." });
  assert.equal((await openGraph(dir)).get(ROW)?.digest, "- kind: doc\n- gist: New.");
  await handlers["graphs/annotate"]({ agent: "Reader", id: ROW, digest: "" });
  assert.equal((await openGraph(dir)).get(ROW)?.digest, "");
  await clean();
});

test("show_graph posts a card for rows the agent owns, with full ids, and refuses the rest", async () => {
  const { handlers, shown, clean } = await scratch();
  const { text } = await handlers["graphs/show"]({
    agent: "Reader",
    rows: ["highly-accurate", ROW],
    note: "The AlphaFold line.",
  });
  assert.match(text, /Shown in the chat/);
  assert.deepEqual(shown, [["Reader", "The AlphaFold line.", { name: "demo", rows: [ROW] }]]);

  await handlers["graphs/show"]({ agent: "Reader" });
  assert.equal(shown.at(-1)?.[1], "The graph in demo.");
  await assert.rejects(
    handlers["graphs/show"]({ agent: "Reader", rows: ["no-such-row"] }),
    /No row|not found|matches/i,
  );
  await assert.rejects(
    handlers["graphs/show"]({ agent: "Reader", graph: "other" }),
    /not one of your graphs/,
  );
  assert.equal(shown.length, 2);
  await clean();
});

test("graph tools forward the calling agent, and only an agent with a graph lists them", async () => {
  const calls: unknown[][] = [];
  const call = async (method: string, params: unknown) => {
    calls.push([method, params]);
    return method === "graphs/assigned" ? [{ name: "demo", groups: [] }] : { text: "a map" };
  };
  assert.equal(await callGraphTool("map_graph", { graph: "demo", budget: 300 }, call, "Reader"), "a map");
  assert.deepEqual(calls.at(-1), [
    "graphs/map",
    { agent: "Reader", graph: "demo", tag: undefined, budget: 300 },
  ]);
  await assert.rejects(callGraphTool("query_graph", {}, call, "Reader"), /Need a question/);
  await callGraphTool("annotate_graph_row", { id: "x", digest: "- kind: doc" }, call, "Reader");
  assert.match(JSON.stringify(calls.at(-1)), /"digest":"- kind: doc"/);
  await assert.rejects(
    callGraphTool("annotate_graph_row", { id: "x", suggest_tag: "t" }, call, "Reader"),
    /needs a reason/,
  );
  assert.equal(await callGraphTool("show_graph", { rows: ["a"], note: "Look." }, call, "Reader"), "a map");
  assert.deepEqual(calls.at(-1), [
    "graphs/show",
    { agent: "Reader", graph: undefined, rows: ["a"], note: "Look." },
  ]);
  await callGraphTool("add_to_graph", { url: "u", entities: ["A"] }, call, "Reader");
  assert.deepEqual(calls.at(-1), [
    "graphs/add",
    {
      agent: "Reader",
      graph: undefined,
      entities: ["A"],
      interfaces: undefined,
      related: undefined,
      url: "u",
      backlog: false,
    },
  ]);
  await assert.rejects(callGraphTool("read_graph_row", { id: "x" }, call), /only for channel members/);
  assert.equal(await callGraphTool("list_tasks", {}, call, "Reader"), undefined);

  const listed = async (assigned: unknown[]) => {
    const reply = await replyToMcp(
      { jsonrpc: "2.0", id: 1, method: "tools/list" },
      async () => assigned,
      "Reader",
    );
    return (reply as { result: { tools: { name: string }[] } }).result.tools.map((tool) => tool.name);
  };
  const names = GRAPH_TOOLS.map((tool) => tool.name);
  assert.deepEqual((await listed([{ name: "demo", groups: [] }])).slice(-names.length), names);
  assert.equal((await listed([])).includes("map_graph"), false);
});
