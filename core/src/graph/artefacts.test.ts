import assert from "node:assert/strict";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { annotateHtml, readAnnotations } from "@lilac/artefact-viewer";
import { openChannelSessions } from "../channel/run.js";
import { Http } from "../literature/http.js";
import type { RosterMember } from "../protocol.js";
import { Trace } from "../trace.js";
import { runGraphCommand } from "./command.js";
import { openGraph } from "./store.js";

const FIXTURES = path.join(import.meta.dirname, "fixtures");
const ROW = "reflexion-language-agents-with-verbal-reinforcement-learning";

const offline = new Http(async () => {
  throw new Error("offline");
}, {});

/** A scratch project whose graph `demo` holds the fixture row that has an artefact. */
async function scratch() {
  const project = await mkdtemp(path.join(tmpdir(), "lilac-graph-artefacts-"));
  const run = async (argv: string[]) => {
    const { code, output } = await runGraphCommand(argv, project, {
      http: offline,
      gate: () => true,
      project,
    });
    return { code, output };
  };
  await run(["init", "demo"]);
  const graph = path.join(project, ".lilac", "graphs", "demo");
  await cp(path.join(FIXTURES, "items", `${ROW}.md`), path.join(graph, "items", `${ROW}.md`));
  await cp(path.join(FIXTURES, "artefacts"), path.join(graph, "artefacts"), { recursive: true });
  return { project, graph, run, clean: () => rm(project, { recursive: true }) };
}

test("a row with an artefact shows its highlights and comments, and not its page marks", async () => {
  const t = await scratch();
  try {
    const { output } = await t.run(["show", ROW]);
    assert.match(output, /artefact: artefacts\/reflexion-.*\.html/);
    assert.match(output, /## Highlights \(2\)/);
    assert.match(
      output,
      /"verbally reflect on task feedback signals" -- The core mechanism: reflection as text, not weights\./,
    );
    assert.match(output, /\n"91% pass@1 accuracy on the HumanEval"\n?/);
    const json = JSON.parse((await t.run(["show", ROW, "--json"])).output) as {
      artefact: string;
      highlights: { quote: string; comment?: string }[];
    };
    assert.equal(json.artefact, `artefacts/${ROW}.html`);
    assert.deepEqual(
      json.highlights.map((mark) => mark.comment),
      ["The core mechanism: reflection as text, not weights.", undefined],
    );
  } finally {
    await t.clean();
  }
});

test("query finds a row by what the user wrote on its artefact, and prints the marks and the file", async () => {
  const t = await scratch();
  try {
    // "weights" appears only in a comment, and "HumanEval" only in a highlight.
    for (const question of ["reflection weights", "HumanEval"]) {
      const { output } = await t.run(["query", question]);
      assert.match(output, new RegExp(ROW), question);
    }
    const { output } = await t.run(["query", "reflection weights"]);
    assert.match(output, /highlights: "verbally reflect on task feedback signals" -- The core mechanism/);
    assert.match(output, new RegExp(`artefact: .*artefacts/${ROW}\\.html`));
    assert.equal((await t.run(["query", "zebra"])).output, "No rows match.");
  } finally {
    await t.clean();
  }
});

test("attach makes a row that is its own artefact, copies the file, and is safe to repeat", async () => {
  const t = await scratch();
  try {
    const file = path.join(t.project, "plan.html");
    await writeFile(
      file,
      '<html><head><title>Envelope plan</title><script type="application/json" id="lilac-artefact">{"id":"a-plan01","title":"Envelope plan","authors":["Numerics"]}</script></head><body><p>Fit it.</p></body></html>',
    );
    const first = await t.run(["attach", "plan.html"]);
    assert.equal(first.output, "envelope-plan: artefacts/envelope-plan.html (0 highlights)");
    const graph = await openGraph(t.graph);
    const row = graph.get("envelope-plan");
    assert.equal(row?.kind, "artefact");
    assert.deepEqual(row?.links, ["lilac:artefact/a-plan01"]);
    assert.deepEqual(row?.authors, ["Numerics"]);
    assert.equal(
      await readFile(path.join(t.graph, "artefacts", "envelope-plan.html"), "utf8"),
      await readFile(file, "utf8"),
    );
    assert.equal((await t.run(["attach", "plan.html"])).output, "envelope-plan (items), already here");
    // The project file keeps changing. The graph's copy does not.
    await writeFile(file, "<p>changed</p>");
    assert.match(await readFile(path.join(t.graph, "artefacts", "envelope-plan.html"), "utf8"), /Fit it\./);
  } finally {
    await t.clean();
  }
});

test("a file with no id of its own gets a stable id from its content, and attach to a row keeps the row's marks", async () => {
  const t = await scratch();
  try {
    await writeFile(
      path.join(t.project, "bare.html"),
      "<html><head><title>Bare</title></head><body><p>x</p></body></html>",
    );
    const { output } = await t.run(["attach", "bare.html", "--backlog"]);
    assert.equal(output, "bare: artefacts/bare.html (0 highlights)");
    const row = (await openGraph(t.graph)).get("bare");
    assert.equal(row?.list, "backlog");
    assert.match(row?.links[0] ?? "", /^lilac:artefact\/a-[0-9a-f]{6}$/);

    // A new body for a row that has marks: the marks come along.
    await writeFile(
      path.join(t.project, "new.html"),
      "<html><head><title>Reflexion v2</title></head><body><p>New text only.</p></body></html>",
    );
    const attached = await t.run(["attach", ROW, "new.html"]);
    assert.equal(attached.output, `${ROW}: artefacts/${ROW}.html (2 highlights)`);
    const html = await readFile(path.join(t.graph, "artefacts", `${ROW}.html`), "utf8");
    assert.match(html, /New text only\./);
    assert.deepEqual(
      readAnnotations(html).map((mark) => mark.id),
      ["n-reflect1", "n-reflect2", "n-reflect3"],
    );
  } finally {
    await t.clean();
  }
});

test("attach checks its input", async () => {
  const t = await scratch();
  try {
    assert.equal((await t.run(["attach", "missing.html"])).code, 4);
    await writeFile(path.join(t.project, "notes.txt"), "x");
    assert.equal((await t.run(["attach", "notes.txt"])).code, 2);
    assert.equal((await t.run(["attach", "nope", "plan.html"])).code, 4);
  } finally {
    await t.clean();
  }
});

test("a mark a person adds in the viewer shows up the next time the graph is read", async () => {
  const t = await scratch();
  try {
    const file = path.join(t.graph, "artefacts", `${ROW}.html`);
    const html = await readFile(file, "utf8");
    await writeFile(
      file,
      annotateHtml(html, {
        type: "add",
        annotation: {
          id: "n-new",
          at: "t",
          kind: "highlight",
          quote: "episodic memory buffer",
          prefix: "",
          suffix: "",
          comment: "Compare with MemGPT.",
        },
      }),
    );
    const { output } = await t.run(["show", ROW]);
    assert.match(output, /## Highlights \(3\)/);
    assert.match(output, /"episodic memory buffer" -- Compare with MemGPT\./);
  } finally {
    await t.clean();
  }
});

// The agent's own route to the marks is the file: the echo agent runs the recipe the skill teaches and
// repeats what it found, with no model and no key.
test("an agent reads a highlight and its comment from the row's file", async () => {
  const t = await scratch();
  const lead: RosterMember = {
    name: "Lead",
    role: "Coordinator",
    harness: "claude-code",
    color: "#fff",
    coordinator: true,
  };
  const channel = openChannelSessions({
    demo: true,
    trace: new Trace(),
    env: {},
    readRules: async () => "",
    mcpServers: () => [],
    onPermission: async () => ({ outcome: "cancelled" }),
  });
  try {
    const file = `.lilac/graphs/demo/artefacts/${ROW}.html`;
    const reply = await channel.run({
      member: lead,
      prompt: `! grep '"kind":"highlight"' ${file}`,
      cwd: t.project,
    });
    assert.match(reply, /"quote":"verbally reflect on task feedback signals"/);
    assert.match(reply, /"comment":"The core mechanism: reflection as text, not weights\."/);
  } finally {
    await channel.close();
    await t.clean();
  }
});
