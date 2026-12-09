import assert from "node:assert/strict";
import { readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import type { GraphRow } from "../remote/wire.js";
import { startFakeGraphs } from "./fake-graphs.test-helper.js";
import { type LocalRow, planPull, planPush, rowHash } from "./sync.js";
import { read, TOKEN, world } from "./sync-world.test-helper.js";

/** A row as the database holds it. */
const dbRow = (id: string, content: string, list = "items", rev = 1): GraphRow => ({
  id,
  list,
  format: "md",
  content,
  columns: {},
  rev,
});

const row = (id: string, text: string, list: LocalRow["list"] = "items"): LocalRow => ({ id, list, text });

const ALPHA = "---\ntitle: Alpha\nlinks:\n  - https://example.com/alpha\n---\n";
const BETA = "---\ntitle: Beta\nlinks:\n  - https://example.com/beta\n---\n";

test("planPull: a row only the database changed is replaced", () => {
  const base = { alpha: rowHash("items", ALPHA) };
  const steps = planPull([row("alpha", ALPHA)], base, [dbRow("alpha", `${ALPHA}new\n`)]);
  assert.deepEqual(
    steps.map((step) => [step.action, step.row.id]),
    [["updated", "alpha"]],
  );
});

test("planPull: a row only the clone changed is left for push", () => {
  const base = { alpha: rowHash("items", ALPHA) };
  assert.deepEqual(planPull([row("alpha", `${ALPHA}mine\n`)], base, [dbRow("alpha", ALPHA)]), []);
  assert.deepEqual(
    planPush([row("alpha", `${ALPHA}mine\n`), row("beta", BETA)], base).map((changed) => changed.id),
    ["alpha", "beta"],
  );
});

test("planPull: a row both sides changed is a conflict and the database wins", () => {
  const base = { alpha: rowHash("items", ALPHA) };
  const [step] = planPull([row("alpha", `${ALPHA}mine\n`)], base, [dbRow("alpha", `${ALPHA}theirs\n`)]);
  assert.equal(step.action, "conflict");
  assert.equal(step.action === "conflict" && step.local.text, `${ALPHA}mine\n`);
});

test("planPull: a new row with a link an unsynced local row has is folded into it", () => {
  const mine = row("my-alpha", `---\ntitle: My Alpha\nlinks:\n  - https://www.example.com/alpha/\n---\n`);
  const steps = planPull([mine, row("beta", BETA)], { beta: rowHash("items", BETA) }, [
    dbRow("alpha", ALPHA),
  ]);
  assert.deepEqual(
    steps.map((step) => [step.action, step.row.id, step.action === "fold" ? step.local.id : undefined]),
    [["fold", "alpha", "my-alpha"]],
  );
});

test("planPull: a new row nobody here has is added, and a deleted file is restored", () => {
  const base = { beta: rowHash("items", BETA) };
  const steps = planPull([], base, [dbRow("alpha", ALPHA), dbRow("beta", BETA)]);
  assert.deepEqual(
    steps.map((step) => [step.action, step.row.id]),
    [
      ["added", "alpha"],
      ["restored", "beta"],
    ],
  );
});

test("planPull: a row moved to another list counts as a local change", () => {
  const base = { alpha: rowHash("items", ALPHA) };
  assert.deepEqual(planPull([row("alpha", ALPHA, "archive")], base, [dbRow("alpha", ALPHA)]), []);
  assert.deepEqual(
    planPush([row("alpha", ALPHA, "archive")], base).map((moved) => moved.list),
    ["archive"],
  );
});

test("a graph made in project A is cloned in B, and a read mark travels both ways", async () => {
  const w = await world();
  try {
    const a = await w.project("a");
    const b = await w.project("b");
    await a.run("init", "reading");
    await a.run("add", "https://example.com/alpha", "--title", "Alpha");
    await a.run("add", "https://example.com/beta", "--title", "Beta", "--backlog");
    const pushed = await a.run("push");
    assert.deepEqual(pushed, { code: 0, output: "pushed 2 rows to reading, now at rev 1" });

    const cloned = await b.run("clone", "reading");
    assert.deepEqual(cloned, { code: 0, output: "Cloned reading at rev 1: 2 rows" });
    assert.match((await b.run("list")).output, /Alpha/);
    assert.match((await b.run("list", "--list", "backlog")).output, /Beta/);
    assert.equal(
      await read(path.join(b.graph(), "items", "alpha.md")),
      await read(path.join(a.graph(), "items", "alpha.md")),
    );
    assert.equal((await read(path.join(b.dir, ".lilac", ".gitignore"))).includes("graphs/"), true);

    await b.run("set", "alpha", "--read");
    assert.equal((await b.run("push")).output, "pushed 1 row to reading, now at rev 2");
    assert.deepEqual(await a.run("pull"), { code: 0, output: "updated alpha\nreading is at rev 2" });
    assert.match((await a.run("list")).output, /^\[x\] alpha/);
    assert.deepEqual(await a.run("pull"), { code: 0, output: "reading is up to date at rev 2" });
    assert.deepEqual(await a.run("push"), { code: 0, output: "reading is up to date at rev 2" });
  } finally {
    await w.close();
  }
});

test("the database gets each row byte for byte, with its frontmatter as columns", async () => {
  const w = await world();
  try {
    const a = await w.project("a");
    await a.run("init", "reading");
    await a.run(
      "add",
      "https://example.com/alpha",
      "--title",
      "Alpha: A Study",
      "--tag",
      "x",
      "--note",
      "Mine.",
    );
    await a.run("push");
    const stored = w.server.graph("reading")?.rows.get("alpha-a-study");
    assert.equal(stored?.content, await read(path.join(a.graph(), "items", "alpha-a-study.md")));
    assert.equal(stored?.columns.title, "Alpha: A Study");
    assert.deepEqual(stored?.columns.tags, ["x"]);
    assert.equal(w.server.graph("reading")?.config, await read(path.join(a.graph(), "graph.toml")));
  } finally {
    await w.close();
  }
});

test("a row edited on both sides: the database wins and the local text is kept in .cache/conflicts", async () => {
  const w = await world();
  try {
    const a = await w.project("a");
    const b = await w.project("b");
    await a.run("init", "reading");
    await a.run("add", "https://example.com/alpha", "--title", "Alpha");
    await a.run("push");
    await b.run("clone", "reading");

    await a.run("set", "alpha", "--note", "From A.");
    await b.run("set", "alpha", "--note", "From B.");
    const mineInB = await read(path.join(b.graph(), "items", "alpha.md"));
    await a.run("push");

    const pulled = await b.run("pull");
    const [kept] = await readdir(path.join(b.graph(), ".cache", "conflicts"));
    assert.equal(pulled.code, 0);
    assert.equal(
      pulled.output,
      `conflict alpha: the database wins, your text is in .cache/conflicts/${kept}\nreading is at rev 2`,
    );
    assert.equal(await read(path.join(b.graph(), ".cache", "conflicts", kept)), mineInB);
    assert.match(await read(path.join(b.graph(), "items", "alpha.md")), /From A\./);
  } finally {
    await w.close();
  }
});

test("push on a stale rev pulls and retries once", async () => {
  const w = await world();
  try {
    const a = await w.project("a");
    await a.run("init", "reading");
    await a.run("add", "https://example.com/alpha", "--title", "Alpha");
    await a.run("push");
    await a.run("add", "https://example.com/beta", "--title", "Beta");

    // Another writer pushes between this push's pull and its send, once.
    w.server.onPush(() => {
      w.server.onPush(undefined);
      w.server.seed("reading", [
        {
          id: "gamma",
          list: "items",
          content: "---\ntitle: Gamma\nlinks: [https://example.com/gamma]\n---\n",
          columns: {},
        },
      ]);
    });
    const result = await a.run("push");
    assert.deepEqual(result, { code: 0, output: "added gamma\npushed 1 row to reading, now at rev 3" });
    assert.deepEqual([...(w.server.graph("reading")?.rows.keys() ?? [])].sort(), ["alpha", "beta", "gamma"]);
    assert.equal(w.server.requests.filter((request) => request.method === "POST").length, 3);
  } finally {
    await w.close();
  }
});

test("push gives up after one retry", async () => {
  const w = await world();
  try {
    const a = await w.project("a");
    await a.run("init", "reading");
    await a.run("add", "https://example.com/alpha", "--title", "Alpha");
    await a.run("push");
    await a.run("set", "alpha", "--read");
    w.server.onPush(() => w.server.seed("reading", []));
    const result = await a.run("push");
    assert.equal(result.code, 1);
    assert.equal(w.server.requests.filter((request) => request.method === "POST").length, 3);
  } finally {
    await w.close();
  }
});

test("a new link another clone already sent is folded into the database's row, then pushed", async () => {
  const w = await world();
  try {
    const a = await w.project("a");
    const b = await w.project("b");
    await a.run("init", "reading");
    await a.run("add", "https://example.com/alpha", "--title", "Alpha");
    await a.run("push");

    await b.run("init", "reading");
    await b.run("add", "https://www.example.com/alpha/", "--title", "My Alpha", "--note", "B's thoughts.");
    const result = await b.run("push");
    assert.equal(result.code, 0);
    assert.match(result.output, /^folded my-alpha into alpha\npushed 1 row to reading, now at rev 2$/);
    assert.deepEqual(await readdir(path.join(b.graph(), "items")), ["alpha.md"]);
    assert.match(await read(path.join(b.graph(), "items", "alpha.md")), /B's thoughts\./);
    assert.match(w.server.graph("reading")?.rows.get("alpha")?.content ?? "", /B's thoughts\./);
  } finally {
    await w.close();
  }
});

test("a row file deleted locally comes back on pull, and an archived row moves lists", async () => {
  const w = await world();
  try {
    const a = await w.project("a");
    const b = await w.project("b");
    await a.run("init", "reading");
    await a.run("add", "https://example.com/alpha", "--title", "Alpha");
    await a.run("add", "https://example.com/beta", "--title", "Beta");
    await a.run("push");
    await b.run("clone", "reading");

    await rm(path.join(b.graph(), "items", "alpha.md"));
    assert.deepEqual(await b.run("pull"), { code: 0, output: "restored alpha\nreading is at rev 1" });
    assert.equal(
      await read(path.join(b.graph(), "items", "alpha.md")),
      await read(path.join(a.graph(), "items", "alpha.md")),
    );

    await a.run("archive", "beta");
    await a.run("push");
    await b.run("pull");
    assert.deepEqual(await readdir(path.join(b.graph(), "archive")), ["beta.md"]);
    assert.deepEqual(await readdir(path.join(b.graph(), "items")), ["alpha.md"]);
  } finally {
    await w.close();
  }
});

test("graph.toml travels with a push and replaces an unchanged clone's copy", async () => {
  const w = await world();
  try {
    const a = await w.project("a");
    const b = await w.project("b");
    await a.run("init", "reading");
    await a.run("push");
    await b.run("clone", "reading");

    const config = `${await read(path.join(a.graph(), "graph.toml"))}\n[tags.methods]\ncolor = "#fff"\nabout = "How"\n`;
    await writeFile(path.join(a.graph(), "graph.toml"), config);
    assert.equal((await a.run("push")).output, "pushed 0 rows to reading, now at rev 2");
    assert.deepEqual(await b.run("pull"), { code: 0, output: "updated graph.toml\nreading is at rev 2" });
    assert.equal(await read(path.join(b.graph(), "graph.toml")), config);
  } finally {
    await w.close();
  }
});

test("more than 200 rows go in batches, each push's rev the next baseRev", async () => {
  const w = await world();
  try {
    const a = await w.project("a");
    await a.run("init", "reading");
    const rows = Array.from({ length: 250 }, (_, n) => ({
      title: `Row ${n}`,
      links: [`https://example.com/${n}`],
    }));
    const file = path.join(a.dir, "rows.json");
    await writeFile(file, JSON.stringify(rows));
    await a.run("upsert", "--json", file);
    assert.equal((await a.run("push")).output, "pushed 250 rows to reading, now at rev 2");
    assert.deepEqual(
      w.server.requests.filter((request) => request.method === "POST").map((request) => request.rows),
      [200, 50],
    );
    assert.equal(w.server.graph("reading")?.rows.size, 250);
  } finally {
    await w.close();
  }
});

test("pull or clone of a graph the database lacks exits 4, and another user's graph is not found", async () => {
  const w = await world();
  try {
    const a = await w.project("a");
    await a.run("init", "reading");
    assert.equal((await a.run("pull")).code, 4);
    assert.equal((await a.run("clone", "nothing")).code, 4);

    w.server.seed("theirs", [], "someone-else");
    const stranger = await a.run("clone", "theirs");
    assert.equal(stranger.code, 4);
    assert.equal((await a.run("clone", "reading")).code, 1); // already a graph here
    assert.equal((await a.run("clone", "../escape")).code, 2);
  } finally {
    await w.close();
  }
});

test("not signed in prints how to sign in; no other command needs the account or the network", async () => {
  const w = await world();
  try {
    const anonymous = { LILAC_CONFIG_DIR: w.env.LILAC_CONFIG_DIR, LILAC_SERVER: w.server.origin };
    const a = await w.project("a", anonymous);
    await a.run("init", "reading");
    for (const command of ["pull", "push"]) {
      const result = await a.run(command);
      assert.equal(result.code, 1);
      assert.equal(result.output, `Not signed in to ${w.server.origin}. Run \`lilac login\`.`);
    }
    assert.equal((await a.run("clone", "reading")).code, 1);

    await a.run("add", "https://example.com/alpha", "--title", "Alpha");
    await a.run("set", "alpha", "--read");
    assert.equal((await a.run("list")).code, 0);
    assert.equal(w.server.requests.length, 0);
  } finally {
    await w.close();
  }
});

test("a clone refuses another server, and no command prints the token", async () => {
  const w = await world();
  try {
    const a = await w.project("a");
    await a.run("init", "reading");
    await a.run("add", "https://example.com/alpha", "--title", "Alpha");
    await a.run("push");
    const other = await startFakeGraphs();
    try {
      const wrong = await a.run("pull", "--server", other.origin);
      assert.equal(wrong.code, 1);
      assert.match(wrong.output, /is synced with reading on http:\/\/127\.0\.0\.1:\d+, not reading on/);
    } finally {
      await other.close();
    }
    assert.equal(
      w.outputs.some((output) => output.includes(TOKEN)),
      false,
    );
  } finally {
    await w.close();
  }
});
