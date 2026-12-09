import assert from "node:assert/strict";
import { readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import { annotateHtml, readAnnotations } from "@lilac/artefact-viewer";
import { planArtefactPull } from "./files.js";
import { read, world } from "./sync-world.test-helper.js";

const PAGE = `<!doctype html><html><head><title>Plan</title>
<script type="application/json" id="lilac-artefact">{"id":"a-plan","title":"Plan"}</script></head>
<body><p>Damping fits the envelope. Gamma is small.</p></body></html>`;

const mark = (id: string, quote: string, comment?: string) => ({
  type: "add" as const,
  annotation: {
    id,
    at: "2026-11-27T00:00:00Z",
    kind: "highlight" as const,
    quote,
    prefix: "",
    suffix: "",
    comment,
  },
});
const ids = (html: string) => readAnnotations(html).map((item) => item.id);
const PDF = Buffer.from("%PDF-1.7\nfake pdf bytes");

/** A clone `a` that attached PAGE and pushed it, and a second clone `b` of the same graph. */
async function twoClones() {
  const w = await world();
  const a = await w.project("a");
  const b = await w.project("b");
  await a.run("init", "reading");
  await writeFile(path.join(a.dir, "plan.html"), PAGE);
  await a.run("attach", "plan.html");
  const pushed = await a.run("push");
  await b.run("clone", "reading");
  const file = (clone: typeof a) => path.join(clone.graph(), "artefacts", "plan.html");
  return { w, a, b, file, pushed };
}

test("planArtefactPull: same, skip, take and merge", () => {
  assert.equal(planArtefactPull("x", "x", undefined), "same");
  // The database has not moved since the last agreement: a local edit waits for push.
  assert.equal(planArtefactPull("x", "mine", "x"), "skip");
  assert.equal(planArtefactPull("y", "x", "x"), "take");
  assert.equal(planArtefactPull("y", undefined, "x"), "take");
  assert.equal(planArtefactPull("y", undefined, undefined), "take");
  assert.equal(planArtefactPull("y", "mine", "x"), "merge");
  assert.equal(planArtefactPull("y", "mine", undefined), "merge");
});

test("push sends an attached artefact after its row, the row notes it, and the next push is a no-op", async () => {
  const { w, a, file, pushed } = await twoClones();
  try {
    assert.match(pushed.output, /^pushed 1 row and 1 artefact to reading, now at rev 2\nupdated plan$/);
    assert.equal(w.server.file("reading", "plan", "artefact")?.toString("utf8"), PAGE);
    // The write named no earlier version.
    assert.deepEqual(w.server.requests.filter((request) => request.method === "PUT").length, 1);
    // The row came back from the database with the file noted in it.
    const row = w.server.graph("reading")?.rows.get("plan");
    assert.match(row?.content ?? "", /\nartefact: \{sha256: [0-9a-f]{64}, bytes: \d+\}\n/);
    assert.equal(await read(path.join(a.graph(), "items", "plan.md")), row?.content);

    const again = await a.run("push");
    assert.match(again.output, /^reading is up to date at rev 2$/);
    assert.equal(w.server.requests.filter((request) => request.method === "PUT").length, 1);
    assert.equal(await read(file(a)), PAGE);
  } finally {
    await w.close();
  }
});

test("a clone downloads the artefact with its row, and a later change replaces it", async () => {
  const { w, a, b, file } = await twoClones();
  try {
    assert.equal(await read(file(b)), PAGE);
    // The clone reads the user's marks off its copy like any other.
    assert.match((await b.run("show", "plan")).output, /artefact: artefacts\/plan\.html/);

    await writeFile(file(a), annotateHtml(PAGE, mark("n-a", "Damping fits the envelope", "Check units.")));
    await a.run("push");
    assert.match((await b.run("pull")).output, /^updated plan\nupdated artefacts\/plan\.html\n/);
    assert.deepEqual(ids(await read(file(b))), ["n-a"]);
    assert.match((await b.run("show", "plan")).output, /"Damping fits the envelope" -- Check units\./);
  } finally {
    await w.close();
  }
});

test("a mark made in a clone is pushed, naming the version it built on", async () => {
  const { w, a, b, file } = await twoClones();
  try {
    await writeFile(file(b), annotateHtml(PAGE, mark("n-b", "Gamma is small")));
    const result = await b.run("push");
    assert.match(result.output, /^pushed 0 rows and 1 artefact to reading/);
    assert.deepEqual(ids(w.server.file("reading", "plan", "artefact")?.toString("utf8") ?? ""), ["n-b"]);
    await a.run("pull");
    assert.deepEqual(ids(await read(file(a))), ["n-b"]);
  } finally {
    await w.close();
  }
});

test("marks added on both sides are kept: the database's text wins, the marks merge", async () => {
  const { w, a, b, file } = await twoClones();
  try {
    await writeFile(file(a), annotateHtml(PAGE, mark("n-a", "Damping fits the envelope")));
    await a.run("push");
    await writeFile(file(b), annotateHtml(PAGE, mark("n-b", "Gamma is small", "Why small?")));

    const result = await b.run("push");
    assert.match(result.output, /merged artefacts\/plan\.html: the database's text, the marks of both\n/);
    // Only marks differed, so no text was lost and nothing is kept aside.
    assert.deepEqual(await readdir(path.join(b.graph(), ".cache")).catch(() => []), []);
    const stored = w.server.file("reading", "plan", "artefact")?.toString("utf8") ?? "";
    assert.deepEqual(ids(stored).sort(), ["n-a", "n-b"]);
    await a.run("pull");
    assert.equal(await read(file(a)), stored);
    assert.equal(await read(file(b)), stored);
  } finally {
    await w.close();
  }
});

test("when both sides changed the text, the database's wins and the clone's is kept aside", async () => {
  const { w, a, b, file } = await twoClones();
  try {
    await writeFile(file(a), PAGE.replace("Gamma is small.", "Gamma is large."));
    await a.run("push");
    const mine = annotateHtml(PAGE.replace("Damping", "Heavy damping"), mark("n-b", "Gamma is small"));
    await writeFile(file(b), mine);

    const result = await b.run("push");
    assert.match(
      result.output,
      /merged artefacts\/plan\.html: the database's text \(yours is kept aside\), the marks of both/,
    );
    const [kept] = await readdir(path.join(b.graph(), ".cache", "conflicts"));
    assert.equal(await read(path.join(b.graph(), ".cache", "conflicts", kept)), mine);
    const stored = w.server.file("reading", "plan", "artefact")?.toString("utf8") ?? "";
    assert.match(stored, /Gamma is large\./);
    assert.doesNotMatch(stored, /Heavy damping/);
    assert.deepEqual(ids(stored), ["n-b"]);
  } finally {
    await w.close();
  }
});

test("a file that moved between the pull and the write is merged, then pushed again", async () => {
  const { w, a, b, file } = await twoClones();
  try {
    await writeFile(file(b), annotateHtml(PAGE, mark("n-b", "Gamma is small")));
    // Another writer replaces the file after b's pull and before its write, once.
    w.server.onFilePut(() => {
      w.server.onFilePut(undefined);
      w.server.putFile(
        "reading",
        "plan",
        "artefact",
        annotateHtml(PAGE, mark("n-a", "Damping fits the envelope")),
      );
    });
    const result = await b.run("push");
    assert.equal(result.code, 0);
    assert.deepEqual(ids(w.server.file("reading", "plan", "artefact")?.toString("utf8") ?? "").sort(), [
      "n-a",
      "n-b",
    ]);
    // The attach push, then b's refused write and its second try.
    assert.equal(w.server.requests.filter((request) => request.method === "PUT").length, 3);
    await a.run("pull");
    assert.deepEqual(ids(await read(file(a))).sort(), ["n-a", "n-b"]);
  } finally {
    await w.close();
  }
});

test("a file with no row is not sent", async () => {
  const { w, a } = await twoClones();
  try {
    await writeFile(path.join(a.graph(), "artefacts", "stray.html"), PAGE);
    assert.match((await a.run("push")).output, /^reading is up to date/);
    assert.equal(w.server.file("reading", "stray", "artefact"), undefined);
  } finally {
    await w.close();
  }
});

test("a PDF goes up with a hash, and comes down once when opened", async () => {
  const { w, a, b } = await twoClones();
  try {
    await writeFile(path.join(a.dir, "plan.pdf"), PDF);
    const up = await a.run("pdf", "plan", "plan.pdf");
    assert.deepEqual(up, {
      code: 0,
      output: path.join(".lilac", "graphs", "reading", ".cache", "pdfs", "plan.pdf"),
    });
    assert.deepEqual(w.server.file("reading", "plan", "pdf"), PDF);
    assert.match(
      w.server.graph("reading")?.rows.get("plan")?.content ?? "",
      /\npdf: \{sha256: [0-9a-f]{64}, bytes: \d+, from: upload\}\n/,
    );

    // A pull never fetches it. Opening it does, once.
    await b.run("pull");
    assert.deepEqual(await readdir(path.join(b.graph(), ".cache")).catch(() => []), []);
    const down = await b.run("pdf", "plan");
    assert.equal(down.code, 0);
    assert.deepEqual(await readFile(path.join(b.dir, down.output)), PDF);
    const gets = () => w.server.requests.filter((request) => request.url.endsWith("/pdf")).length;
    const before = gets();
    await b.run("pdf", "plan");
    assert.equal(gets(), before + 1, "asked for the link, not for the bytes, the second time");

    assert.equal((await b.run("pdf", "plan", "missing.pdf")).code, 4);
  } finally {
    await w.close();
  }
});

test("a PDF the database has and this clone has not seen is not overwritten", async () => {
  const { w, a, b } = await twoClones();
  try {
    await writeFile(path.join(a.dir, "plan.pdf"), PDF);
    await a.run("pdf", "plan", "plan.pdf");
    await b.run("pull");
    await writeFile(path.join(b.dir, "other.pdf"), Buffer.from("%PDF-1.4\nanother"));
    const result = await b.run("pdf", "plan", "other.pdf");
    assert.equal(result.code, 1);
    assert.match(result.output, /changed since you read it/);
    assert.deepEqual(w.server.file("reading", "plan", "pdf"), PDF);
    assert.equal((await b.run("pdf", "nobody")).code, 4);
  } finally {
    await w.close();
  }
});

test("detach removes the local file, and push removes the artefact from the database and the PDF stays", async () => {
  const { w, a, b, file } = await twoClones();
  try {
    await writeFile(path.join(a.dir, "plan.pdf"), PDF);
    await a.run("pdf", "plan", "plan.pdf");

    const detached = await a.run("detach", "plan");
    assert.equal(detached.code, 0);
    assert.match(detached.output, /^plan: removed artefacts\/plan\.html/);
    assert.equal(await read(file(a)).catch(() => "gone"), "gone");
    // Nothing leaves this machine until push.
    assert.ok(w.server.file("reading", "plan", "artefact"));
    assert.doesNotMatch((await a.run("show", "plan")).output, /artefact:/);

    const pushed = await a.run("push");
    assert.match(pushed.output, /^pushed 0 rows to reading, removed 1 artefact, now at rev \d+/);
    assert.equal(w.server.file("reading", "plan", "artefact"), undefined);
    assert.ok(w.server.file("reading", "plan", "pdf"), "the PDF is not the artefact");
    const row = w.server.graph("reading")?.rows.get("plan");
    assert.doesNotMatch(row?.content ?? "", /\nartefact: /);
    assert.equal(await read(path.join(a.graph(), "items", "plan.md")), row?.content);
    assert.match((await a.run("push")).output, /is up to date/);

    // The other clone follows the deletion on its next pull.
    assert.match((await b.run("pull")).output, /removed artefacts\/plan\.html/);
    assert.equal(await read(file(b)).catch(() => "gone"), "gone");
    assert.equal((await a.run("detach", "plan")).code, 4);
    assert.equal((await a.run("detach", "nobody")).code, 4);
  } finally {
    await w.close();
  }
});

test("a deletion pulled over an edited local artefact keeps the edit, and push puts it back", async () => {
  const { w, a, b, file } = await twoClones();
  try {
    await a.run("detach", "plan");
    await a.run("push");
    const edited = annotateHtml(PAGE, mark("n-b", "Gamma is small"));
    await writeFile(file(b), edited);

    const result = await b.run("pull");
    assert.doesNotMatch(result.output, /removed artefacts/);
    assert.equal(await read(file(b)), edited);
    await b.run("push");
    assert.deepEqual(ids(w.server.file("reading", "plan", "artefact")?.toString("utf8") ?? ""), ["n-b"]);
  } finally {
    await w.close();
  }
});

test("a detach loses to a change another writer made since: the database's artefact comes back", async () => {
  const { w, a, b, file } = await twoClones();
  try {
    await a.run("detach", "plan");
    await writeFile(file(b), annotateHtml(PAGE, mark("n-b", "Gamma is small")));
    await b.run("push");

    const result = await a.run("push");
    assert.equal(result.code, 0);
    assert.deepEqual(ids(await read(file(a))), ["n-b"]);
    assert.ok(w.server.file("reading", "plan", "artefact"));
  } finally {
    await w.close();
  }
});
