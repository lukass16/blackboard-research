import assert from "node:assert/strict";
import { mkdir, mkdtemp, truncate, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { runGraphCommand } from "../command.js";
import { ignoreMatcher, linkedPaths } from "./files.js";
import { serviceWorld } from "./world.test-helper.js";

let w: Awaited<ReturnType<typeof serviceWorld>>;
let dir: string;
before(async () => {
  w = await serviceWorld();
  dir = await mkdtemp(path.join(tmpdir(), "lilac-add-"));
  const files: Record<string, string> = {
    "notes/index.md":
      "# Index\n\nSee [the plan](design/plan.md) and [[tasks]]. Also [web](https://example.com/x.md).",
    "notes/tasks.md": "# Tasks\n\nBuild the cavity mount.",
    "notes/design/plan.md": "# Plan\n\nThe cavity is a fibre loop.\n\n## Budget\n\nForty thousand euros.",
    "notes/data.bin": "\u0000\u0001\u0002",
    "notes/empty.md": "",
    "notes/.secret": "hidden",
    "notes/node_modules/x.js": "x",
    "notes/drafts/skip.md": "# Skip",
    "notes/.gitignore": "drafts/\n*.log\n",
    "notes/run.log": "log",
    "good-task.md": "# A good task\n\nIt has a clear outcome.",
  };
  for (const [file, text] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(dir, file)), { recursive: true });
    await writeFile(path.join(dir, file), text);
  }
  w.server.seed("kb", [], { about: "Knowledge" });
});
after(() => w.close());

const run = (...argv: string[]) => w.run(dir, argv, w.envFor(w.token, "kb"));
const rows = () => w.server.graph("kb")?.rows;

test("a folder becomes one row per file, in groups that follow its folders, and skips what is ignored", async () => {
  const { code, output } = await run("add", "notes", "--group", "tasks");
  assert.equal(code, 0, output);
  assert.match(output, /^added notes\/data\.bin -> data\nadded notes\/design\/plan\.md -> plan\n/m);
  assert.match(output, /\n4 items: 4 added, 0 updated, 0 unchanged, 2 related links/);
  assert.match(output, /skipped \d+: .*notes\/\.secret \(ignored\)/);
  assert.match(output, /notes\/empty\.md \(empty\)/);
  assert.deepEqual([...(rows()?.keys() ?? [])].sort(), ["data", "index", "plan", "tasks"]);
  assert.deepEqual(rows()?.get("plan")?.tags, ["tasks/design"]);
  assert.deepEqual(rows()?.get("index")?.tags, ["tasks"]);
  // Markdown links and wiki links between added files are related links; a web link is not.
  assert.deepEqual(rows()?.get("index")?.related.sort(), ["plan", "tasks"]);
  assert.equal(rows()?.get("index")?.original?.type, "text/markdown");
});

test("adding it again changes nothing", async () => {
  const rev = w.server.graph("kb")?.rev;
  const before = w.server.requests.length;
  const { output } = await run("add", "notes", "--group", "tasks");
  assert.equal(
    output.split("\n")[0],
    "4 items: 0 added, 0 updated, 4 unchanged, skipped 6: notes/.gitignore (ignored), notes/.secret (ignored), notes/drafts (ignored), notes/empty.md (empty), notes/node_modules (ignored), ...",
  );
  assert.equal(w.server.graph("kb")?.rev, rev);
  // One listing says every file is already there, so nothing is sent: no upload and no edit.
  const sent = w.server.requests.slice(before).filter((request) => request.method !== "GET");
  assert.deepEqual(sent, []);
});

test("a changed file updates its row, and its new text is found", async () => {
  await writeFile(
    path.join(dir, "notes/tasks.md"),
    "# Tasks\n\nBuild the cavity mount and the photodiode amplifier.",
  );
  const before = w.server.requests.length;
  const { output } = await run("add", "notes", "--group", "tasks");
  // Only the edited file goes up.
  const puts = w.server.requests.slice(before).filter((request) => request.method === "PUT");
  assert.equal(puts.length, 1);
  assert.match(puts[0].url, /path=notes%2Ftasks\.md/);
  assert.match(output, /^updated notes\/tasks\.md -> tasks\n4 items: 0 added, 1 updated, 3 unchanged/);
  assert.equal(rows()?.size, 4);
  assert.match((await run("search", "photodiode amplifier")).output, /^1\. tasks {2}Tasks/);
});

test("a single file, a web link, and a dry run", async () => {
  const before = w.server.requests.filter((request) => request.method !== "GET").length;
  assert.match(
    (await run("add", "good-task.md", "https://example.com/paper", "--dry-run")).output,
    /^would add link https:\/\/example\.com\/paper\nwould upload good-task\.md\n2 to add or update, 0 unchanged/,
  );
  assert.equal(w.server.requests.filter((request) => request.method !== "GET").length, before);
  const added = await run("add", "good-task.md", "https://example.com/paper");
  assert.match(
    added.output,
    /added https:\/\/example\.com\/paper -> https-example-com-paper\nadded good-task\.md -> a-good-task/,
  );
  assert.match(
    (await run("add", "https://example.com/paper")).output,
    /^1 item: 0 added, 0 updated, 1 unchanged/,
  );
  assert.equal((await run("add", "good-task.md", "https://example.com/paper", "--title", "x")).code, 2);
});

test("a path that is not there says where links start, and an oversize file is skipped", async () => {
  const missing = await run("add", "nope.md");
  assert.equal(missing.code, 4);
  assert.match(missing.output, /No file or folder nope\.md\. A web link starts with https:\/\//);
  await mkdir(path.join(dir, "big"), { recursive: true });
  await writeFile(path.join(dir, "big/huge.bin"), "x");
  await truncate(path.join(dir, "big/huge.bin"), 51 * 1024 * 1024);
  assert.match(
    (await run("add", "big")).output,
    /^0 items: 0 added, 0 updated, 0 unchanged, skipped 1: big\/huge\.bin \(over 50 MB\)/,
  );
});

test("the old broken row is gone: a local add of a file refuses and writes nothing", async () => {
  const project = await mkdtemp(path.join(tmpdir(), "lilac-local-"));
  await writeFile(path.join(project, "note.md"), "# Note");
  await runGraphCommand(["init", "mine"], project);
  const added = await runGraphCommand(["add", "note.md"], project, undefined, {});
  assert.equal(added.code, 2);
  assert.match(added.output, /is a file or folder, not a link\. To upload files, set LILAC_API_TOKEN/);
  assert.equal((await runGraphCommand(["list"], project, undefined, {})).output, "");
});

test("the ignore matcher and link finder", () => {
  const ignored = ignoreMatcher(["# c", "*.log", "/build", "docs/**/tmp", "out/"]);
  assert.deepEqual(
    ["a.log", "x/b.log", "build/a.md", "src/build/a.md", "docs/x/y/tmp/a.md", "out/a.md", "src/a.md"].map(
      ignored,
    ),
    [true, true, true, false, true, true, false],
  );
  const set = new Set(["a/one.md", "a/two.md", "b/two.md", "c.md"]);
  assert.deepEqual(
    linkedPaths(
      "a/one.md",
      "[x](two.md) [y](../c.md#top) [z](https://a.b/c.md) [[c]] [[two]] [self](one.md)",
      set,
    ).sort(),
    ["a/two.md", "c.md"],
  );
});
