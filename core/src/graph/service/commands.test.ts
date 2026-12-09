import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { nodeFetch } from "../../remote/net.js";
import { runGraphCommand } from "../command.js";
import { runServiceCommand } from "./commands.js";
import { serviceWorld } from "./world.test-helper.js";

let w: Awaited<ReturnType<typeof serviceWorld>>;
before(async () => {
  w = await serviceWorld();
  w.server.seed(
    "notes",
    [
      {
        id: "kickoff",
        title: "Kickoff",
        tags: ["plans"],
        summary: "How the project began.",
        related: ["tasks"],
        text: "Intro.\n\n## Budget\n\nThe lab approved a grant of forty thousand euros for crystal growth.",
      },
      {
        id: "tasks",
        title: "Tasks",
        tags: ["plans/design"],
        summary: "What to build.",
        text: "# Tasks\n\nDesign the cavity mount.",
      },
    ],
    { about: "Lab notes" },
  );
});
after(() => w.close());

const run = (...argv: string[]) => w.run(".", argv);

test("new makes a graph, again keeps it, graphs lists it, and a dry run asks nobody", async () => {
  const before = w.server.requests.length;
  assert.deepEqual(await run("new", "scratch", "--about", "Try-outs", "--dry-run"), {
    code: 0,
    output: "Would make graph scratch: Try-outs",
  });
  assert.equal(w.server.requests.length, before);
  assert.equal((await run("new", "scratch", "--about", "Try-outs")).output, "Made graph scratch");
  assert.match((await run("new", "scratch", "--about", "Other")).output, /^Graph scratch already exists/);
  assert.equal(w.server.graph("notes")?.rows.size, 2);
  assert.match((await run("graphs")).output, /^notes {2}2 rows {2}Lab notes\nscratch {2}0 rows {2}Other$/);
  assert.equal((await run("new", "bad name")).code, 2);
  assert.equal((await run("new", "x", "--about", "a".repeat(161))).code, 2);
});

test("map shows the groups as a tree, the newest rows and whether the graph is small", async () => {
  assert.equal((await run("group", "plans", "--about", "What we decided to do")).code, 0);
  const { output } = await run("map");
  assert.match(
    output,
    /^notes {2}Lab notes\nhttp:\/\/.*\/graphs\/notes\n2 rows, ~\dk tokens: small enough to read whole/,
  );
  assert.match(output, /\nplans {2}\(2\) {2}What we decided to do\n {2}plans\/design {2}\(1\)\n/);
  assert.match(output, /Newest:\n {2}tasks {2}Tasks/);
  assert.deepEqual(
    JSON.parse((await run("map", "--json")).output).groups[0].groups.map(
      (group: { path: string }) => group.path,
    ),
    ["plans/design"],
  );
  // An empty line removes it.
  assert.match((await run("group", "plans", "--about", "")).output, /line removed/);
  assert.doesNotMatch((await run("map")).output, /What we decided/);
  assert.equal((await run("group", "plans")).code, 2);
});

test("search finds a fact deep in a note and names the part to read", async () => {
  const { output } = await run("search", "grant for crystal growth");
  assert.match(
    output,
    /^1\. kickoff {2}Kickoff {2}part 2 "Budget" {2}\(words\)\n {3}The lab approved a grant/,
  );
  // Rows one step away come along, marked with where they came from.
  assert.match(output, /One step away:\n {2}tasks {2}Tasks {2}\(related, from kickoff\)/);
  assert.match((await run("search", "forty thousand euros", "--exact")).output, /kickoff/);
  assert.match((await run("search", "zebra")).output, /^No passages match\. Try other words/);
  // Out-of-range limits are refused here, as the service would.
  for (const flags of [
    ["--budget", "100"],
    ["--limit", "26"],
    ["--limit", "0"],
  ])
    assert.equal((await run("search", "grant", ...flags)).code, 2, flags.join(" "));
  assert.equal((await run("search", "g")).code, 2);
  assert.equal(
    (await run("search", "grant", "--limit", "1")).output.split("\n\n")[0].startsWith("1. "),
    true,
  );
});

test("read lists a row's parts, and one part is read alone", async () => {
  const row = (await run("read", "kickoff")).output;
  assert.match(row, /^Kickoff\nid: kickoff \(paper, items\)\ngroup: plans\nrelated: tasks\n/);
  assert.match(row, /Summary: How the project began\./);
  assert.match(
    row,
    /Parts \(read with --part <n>, or a range like 2-4\):\n {2}1 {2}Kickoff .*\n {2}2 {2}Budget/,
  );
  const part = (await run("read", "kickoff", "--part", "2")).output;
  assert.match(part, /^kickoff, part 2 of 2, Budget\n.*\n\nThe lab approved a grant/);
  assert.equal((await run("read", "kickoff", "--part", "9")).code, 4);
  // A range reads consecutive parts as one.
  assert.match((await run("read", "kickoff", "--part", "1-2")).output, /^kickoff, part 1-2 of 2, Kickoff\n/);
  assert.equal((await run("read", "kickoff", "--part", "2-1")).code, 4);
  assert.equal((await run("read", "kickoff", "--part", "two")).code, 2);
  assert.equal(JSON.parse((await run("read", "kickoff", "--json")).output).id, "kickoff");
  // A one-part row shows its text at once, so "read every row" on a small graph shows every row.
  assert.match((await run("read", "tasks")).output, /Design the cavity mount\.$/);
});

test("new on a graph that exists keeps its rows and its line unless --about is given", async () => {
  await run("new", "keeper", "--about", "First line");
  assert.match((await run("new", "keeper")).output, /^Graph keeper already exists, rows kept\./);
  assert.equal(w.server.graph("keeper")?.about, "First line");
  assert.match((await run("new", "keeper", "--about", "Second")).output, /its line is now/);
  assert.equal(w.server.graph("keeper")?.about, "Second");
});

test("set edits what an agent may, and only suggests a group for the owner's rows", async () => {
  assert.equal((await run("set", "tasks", "--summary", "Build list", "--relate", "kickoff")).code, 0);
  const tasks = w.server.graph("notes")?.rows.get("tasks");
  assert.equal(tasks?.summary, "Build list");
  assert.deepEqual(tasks?.related, ["kickoff"]);
  const proposed = await run("set", "tasks", "--group", "plans/build", "--relate=-kickoff");
  assert.match(proposed.output, /Suggested group plans\/build: its owner places the row\./);
  assert.deepEqual(tasks?.tags, ["plans/design"]);
  assert.deepEqual(tasks?.related, []);
  assert.equal((await run("set", "tasks")).code, 2);
  assert.match((await run("set", "tasks", "--summary", "x", "--dry-run")).output, /^Would set tasks/);
  assert.equal(tasks?.summary, "Build list");
});

test("every failure names the next step and none prints the token", async () => {
  const readOnly = w.server.issue("test", { readOnly: true });
  const limited = w.server.issue("test", { graphs: ["scratch"] });
  const revoked = w.server.issue("test");
  w.server.revoke(revoked);
  const cases: [string, Awaited<ReturnType<typeof w.run>>][] = [
    ["no token", await w.run(".", ["map"], w.envFor(undefined, "notes"))],
    ["no graph", await w.run(".", ["map"], w.envFor(w.token))],
    ["revoked", await w.run(".", ["map"], w.envFor(revoked, "notes"))],
    ["read-only write", await w.run(".", ["set", "tasks", "--summary", "x"], w.envFor(readOnly, "notes"))],
    ["limited", await w.run(".", ["map"], w.envFor(limited, "notes"))],
    ["unknown row", await w.run(".", ["read", "nope"])],
    ["unknown flag", await w.run(".", ["read", "--nope"])],
    [
      "unreachable",
      await w.run(".", ["map"], { ...w.envFor(w.token, "notes"), LILAC_SERVER: "http://127.0.0.1:1" }),
    ],
    [
      "insecure server",
      await w.run(".", ["map"], { ...w.envFor(w.token, "notes"), LILAC_SERVER: "http://example.com" }),
    ],
  ];
  const codes = Object.fromEntries(cases.map(([name, result]) => [name, result.code]));
  assert.deepEqual(codes, {
    "no token": 1,
    "no graph": 2,
    revoked: 1,
    "read-only write": 1,
    limited: 4,
    "unknown row": 4,
    "unknown flag": 2,
    unreachable: 1,
    "insecure server": 1,
  });
  for (const [name, { output }] of cases) {
    assert.match(output, /LILAC_|`|Check|Run|[Mm]ake|Wait|usage|https/, `${name}: ${output}`);
    for (const secret of [w.token, readOnly, limited, revoked]) assert.ok(!output.includes(secret), name);
  }
  // Reads still work on a read-only token.
  assert.equal((await w.run(".", ["map"], w.envFor(readOnly, "notes"))).code, 0);
});

test("help exits 0, an unknown verb exits 2, and lilac graph reaches the service only with a token", async () => {
  assert.equal((await run("--help")).code, 0);
  assert.equal((await run("read", "--help")).code, 0);
  assert.equal((await run("nope")).code, 2);
  const env = w.envFor(w.token, "notes");
  assert.match((await runGraphCommand(["map"], ".", undefined, env)).output, /^notes {2}Lab notes/);
  // Without a token `map` is the clone's `tags`, and a platform-only verb says what is missing.
  const local = await runGraphCommand(["map"], "/nonexistent-lilac-project", undefined, {
    ...w.envFor(undefined),
  });
  assert.notEqual(local.code, 0);
  assert.doesNotMatch(local.output, /LILAC_API_TOKEN/);
  assert.match(
    (await runGraphCommand(["graphs"], ".", undefined, w.envFor(undefined))).output,
    /LILAC_API_TOKEN/,
  );
});

const DIGEST = [
  "- kind: benchmark",
  "- gist: A tiny benchmark of cavity tasks.",
  "",
  "### Tasks",
  "| task | does | tests |",
  "|---|---|---|",
  "| Mount design | places the cavity | alignment |",
  "| Budget check | adds up the grant | arithmetic |",
].join("\n");

test("digest stores a file or standard input, and read shows it, a table and one entry", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "lilac-digest-"));
  await writeFile(path.join(dir, "d.md"), DIGEST);
  assert.equal((await run("digest", "kickoff")).code, 2);
  assert.equal((await run("digest", "kickoff", "--file", "missing.md")).code, 2);
  assert.match(
    (await w.run(dir, ["digest", "kickoff", "--file", "d.md", "--dry-run"])).output,
    /^Would write a digest/,
  );
  assert.equal(w.server.graph("notes")?.rows.get("kickoff")?.digest, "");

  const saved = await w.run(dir, ["digest", "kickoff", "--file", "d.md"]);
  assert.match(saved.output, /^Digest saved on kickoff\./);
  assert.equal(w.server.graph("notes")?.rows.get("kickoff")?.digest, DIGEST);

  const row = (await run("read", "kickoff")).output;
  assert.match(row, /Digest \(benchmark\): A tiny benchmark of cavity tasks\./);
  assert.match(row, /tasks {2}2 entries, ~\d+ tokens {2}\(task, does, tests\)/);
  assert.match(
    (await run("read", "kickoff", "--table", "tasks")).output,
    /\ntasks\/mount-design {2}Mount design \| places/,
  );
  const entry = (await run("read", "kickoff", "--entry", "tasks/budget-check")).output;
  assert.match(entry, /1 entry/);
  assert.doesNotMatch(entry, /mount-design/);

  const missing = await run("read", "kickoff", "--table", "results");
  assert.equal(missing.code, 4);
  assert.match(missing.output, /tables tasks/);
  assert.equal((await run("read", "kickoff", "--table", "tasks", "--part", "1")).code, 2);

  // A hit on a table entry names its address and the read that opens it.
  const hit = (await run("search", "alignment")).output;
  assert.match(hit, /benchmark {2}entry tasks\/mount-design/);
  assert.match(hit, /read: lilac-graph read kickoff --table tasks/);

  const piped = await runServiceCommand(["digest", "tasks", "--file", "-"], {
    env: w.envFor(w.token, "notes"),
    fetch: nodeFetch,
    prog: "lilac-graph",
    cwd: dir,
    stdin: async () => DIGEST,
  });
  assert.match(piped.output, /^Digest saved on tasks\./);

  await writeFile(path.join(dir, "bad.md"), "- kind: tool");
  assert.equal((await w.run(dir, ["digest", "kickoff", "--file", "bad.md"])).code, 1);
  await writeFile(path.join(dir, "huge.md"), "x".repeat(12_001));
  assert.equal((await w.run(dir, ["digest", "kickoff", "--file", "huge.md"])).code, 2);
  await writeFile(path.join(dir, "none.md"), "");
  assert.equal(
    (await w.run(dir, ["digest", "kickoff", "--file", "none.md"])).output,
    "Digest removed from kickoff.",
  );
});

test("guide digest prints the digest page, and an unknown page exits 2", async () => {
  assert.match((await run("guide", "digest")).output, /^# Lilac graph: writing a digest/);
  assert.equal((await run("guide", "other")).code, 2);
});

const METHOD_DIGEST = [
  "- kind: method",
  "- gist: A planner that follows the Kickoff plan.",
  "",
  "### Components",
  "| part | does |",
  "|---|---|",
  "| Search | looks ahead |",
].join("\n");

test("map shows digest coverage, kinds and tables, and cards for a group, a kind or every row", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "lilac-map-"));
  await writeFile(path.join(dir, "bench.md"), DIGEST);
  await writeFile(path.join(dir, "method.md"), METHOD_DIGEST);
  await w.run(dir, ["digest", "kickoff", "--file", "bench.md"]);
  await w.run(dir, ["digest", "tasks", "--file", "method.md"]);

  const map = (await run("map")).output;
  assert.match(map, /\nDigests: 2 of 2 rows\nKinds: benchmark 1, method 1\n/);
  assert.match(map, /Table tasks: 2 entries in 1 rows \(task, does, tests\)/);
  assert.match(map, /Table components: 1 entries in 1 rows \(part, does\)/);
  assert.doesNotMatch(map, /\nRows \(/, "no cards unless asked");

  const method = (await run("map", "--kind", "method")).output;
  assert.match(method, /\nRows \(1\):\n {2}tasks {2}method {2}plans\/design {2}A planner that follows/);
  assert.doesNotMatch(method, /kickoff {2}benchmark/);
  assert.match((await run("map", "--group", "plans/design")).output, /Rows \(1\):\n {2}tasks /);
  assert.match((await run("map", "--rows")).output, /Rows \(2\):\n {2}kickoff {2}benchmark/);
  assert.equal((await run("map", "--rows", "--budget", "50")).code, 2);
  assert.equal(JSON.parse((await run("map", "--rows", "--json")).output).cards.length, 2);
});

test("table lists one digest table across rows, with the columns, the match and the filters asked for", async () => {
  const all = (await run("table", "tasks")).output;
  assert.match(
    all,
    /^tasks: 2 entries\ncolumns: task \| does \| tests\nkickoff {2}tasks\/mount-design {2}Mount design \|/,
  );
  assert.match(
    (await run("table", "tasks", "--columns", "tests")).output,
    /columns: task \| tests\n.*Mount design \| alignment/,
  );
  const matched = (await run("table", "tasks", "--match", "arithmetic")).output;
  assert.match(matched, /^tasks: 1 entry/);
  assert.doesNotMatch(matched, /mount-design/);
  assert.match(
    (await run("table", "components", "--kind", "method")).output,
    /tasks {2}components\/search {2}Search \| looks ahead/,
  );
  assert.match((await run("table", "tasks", "--kind", "method")).output, /^tasks: 0 entries/);
  assert.equal((await run("table")).code, 2);
  assert.equal((await run("table", "tasks", "--budget", "1")).code, 2);
});

test("search --in, --kind and --group narrow the hits and say how many they left out", async () => {
  const open = (await run("search", "alignment grant")).output;
  assert.doesNotMatch(open, /outside this filter/);
  const inTable = (await run("search", "alignment grant", "--in", "tasks")).output;
  assert.match(inTable, /entry tasks\/mount-design/);
  assert.doesNotMatch(inTable, /part \d/);
  assert.match(inTable, /\n\d+ more outside this filter: search again without --in, --kind or --group\.$/);
  assert.match(
    (await run("search", "alignment", "--kind", "method")).output,
    /^No passages match\..*\n\d+ more outside this filter/s,
  );
  assert.match((await run("search", "grant", "--group", "plans")).output, /kickoff/);
  assert.equal(
    JSON.parse((await run("search", "alignment", "--in", "tasks", "--json")).output).elsewhere >= 0,
    true,
  );
});

test("digest --missing lists the rows that need one, and a digest or set prints where the row could go", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "lilac-place-"));
  await writeFile(path.join(dir, "empty.md"), "");
  await w.run(dir, ["digest", "tasks", "--file", "empty.md"]);
  const missing = (await run("digest", "--missing")).output;
  assert.match(missing, /^1 row needs a digest:\n {2}tasks {2}missing {2}~\d+ tokens {2}Tasks\n/);
  assert.match(missing, /lilac-graph digest <row> --file digest\.md/);
  assert.equal((await run("digest", "--missing", "tasks")).code, 2);
  assert.equal((await run("digest")).code, 2);

  await writeFile(path.join(dir, "method.md"), METHOD_DIGEST);
  const placed = (await w.run(dir, ["digest", "tasks", "--file", "method.md"])).output;
  assert.match(placed, /^Digest saved on tasks\.\n\nPlace the row\. Nearest rows:\n {2}kickoff {2}plans /);
  assert.match(placed, /Named in the digest: kickoff\n/);
  assert.match(placed, /\nThen: lilac-graph set tasks --group plans --relate kickoff$/);
  assert.equal((await run("digest", "--missing")).output, "Every row has a current digest.");

  const set = (await run("set", "tasks", "--summary", "What to build next.")).output;
  assert.match(set, /^Set tasks: summary\n\nPlace the row\./);
  assert.doesNotMatch((await run("set", "tasks", "--title", "Tasks")).output, /Place the row/);
});
