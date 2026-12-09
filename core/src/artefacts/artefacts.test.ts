import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { readMeta } from "@lilac/artefact-viewer";
import { Orchestrator } from "../orchestrator.js";
import { openProject } from "../project.js";
import { Trace } from "../trace.js";
import { isArtefactPath } from "./format.js";
import { openArtefacts } from "./store.js";

const note = (title: string) => `<!doctype html>
<html><head><meta charset="utf-8"><title>ignored</title>
<script type="application/json" id="lilac-artefact">
{"v":1,"id":"a-1","type":"note","title":"${title}","createdBy":"Numerics","createdAt":"2026-11-06T10:00:00Z"}
</script></head>
<body><article id="lilac-doc"><p data-lilac-id="b1">Damping fits the envelope.</p></article></body></html>
`;

const bareView =
  "<!doctype html><html><head><title>Fit &amp; envelope</title></head><body><svg></svg></body></html>";

async function scratchProject() {
  const dir = await realpath(await mkdtemp(path.join(tmpdir(), "lilac-artefacts-")));
  await writeFile(path.join(dir, "lilac.toml"), "");
  return dir;
}

/** macOS FSEvents can miss a write made before the watcher is armed, so write until it is seen. */
async function writeUntilSeen(file: string, html: string, seen: () => boolean) {
  const deadline = Date.now() + 2000;
  while (!seen() && Date.now() < deadline) {
    await writeFile(file, html);
    await new Promise((resolve) => setTimeout(resolve, 80));
  }
}

test("metadata comes from the in-file block", () => {
  const meta = readMeta(note("Envelope fit"), "file");
  assert.deepEqual(
    { id: meta.id, type: meta.type, title: meta.title, createdBy: meta.createdBy, createdAt: meta.createdAt },
    {
      id: "a-1",
      type: "note",
      title: "Envelope fit",
      createdBy: "Numerics",
      createdAt: "2026-11-06T10:00:00Z",
    },
  );
});

test("a file without a block is a view, titled by <title> or its name", () => {
  assert.equal(readMeta(bareView, "fit").type, "view");
  assert.equal(readMeta(bareView, "fit").title, "Fit & envelope");
  assert.equal(readMeta("<p>plot</p>", "gamma-sweep").title, "gamma-sweep");
  // A broken block or an unknown type never makes a file editable.
  const broken = '<script type="application/json" id="lilac-artefact">{"type":"note",</script>';
  assert.equal(readMeta(broken, "file").type, "view");
  const unknown = '<script type="application/json" id="lilac-artefact">{"type":"report"}</script>';
  assert.equal(readMeta(unknown, "file").type, "view");
});

test("only html under artefacts/ or directly in .lilac/views is an artefact", () => {
  assert.ok(isArtefactPath(path.join("artefacts", "fit.html")));
  assert.ok(isArtefactPath(path.join("artefacts", "fits", "gamma.HTML")));
  assert.ok(isArtefactPath(path.join(".lilac", "views", "sweep.html")));
  assert.ok(!isArtefactPath("artefacts.html"));
  assert.ok(!isArtefactPath(path.join("artefacts", "notes.md")));
  assert.ok(!isArtefactPath(path.join("artefacts", ".drafts", "x.html")));
  assert.ok(!isArtefactPath(path.join(".lilac", "views", "old", "x.html")));
  assert.ok(!isArtefactPath(path.join("docs", "page.html")));
  // A graph row's artefact is reported when it changes, but only that one folder of the clone.
  assert.ok(isArtefactPath(path.join(".lilac", "graphs", "reading", "artefacts", "attention.html")));
  assert.ok(!isArtefactPath(path.join(".lilac", "graphs", "reading", "items", "attention.html")));
  assert.ok(!isArtefactPath(path.join(".lilac", "graphs", "reading", "artefacts", "deep", "x.html")));
});

test("the list reads both folders, newest first, and skips symlinks and other files", async () => {
  const dir = await scratchProject();
  const outside = await mkdtemp(path.join(tmpdir(), "lilac-outside-"));
  const project = await openProject(dir);
  const artefacts = openArtefacts(project);
  try {
    await mkdir(path.join(dir, "artefacts", "fits"), { recursive: true });
    await mkdir(path.join(dir, ".lilac", "views"), { recursive: true });
    await writeFile(path.join(dir, "artefacts", "fits", "gamma.html"), note("Gamma fit"));
    await writeFile(path.join(dir, "artefacts", "readme.md"), "# not an artefact\n");
    await writeFile(path.join(outside, "secret.html"), bareView);
    await symlink(path.join(outside, "secret.html"), path.join(dir, "artefacts", "link.html"));
    await new Promise((resolve) => setTimeout(resolve, 20));
    await writeFile(path.join(dir, ".lilac", "views", "sweep.html"), bareView);

    const list = await artefacts.list();
    assert.deepEqual(
      list.map(({ path, type, title, kept, createdBy }) => ({ path, type, title, kept, createdBy })),
      [
        {
          path: path.join(".lilac", "views", "sweep.html"),
          type: "view",
          title: "Fit & envelope",
          kept: false,
          createdBy: undefined,
        },
        {
          path: path.join("artefacts", "fits", "gamma.html"),
          type: "note",
          title: "Gamma fit",
          kept: true,
          createdBy: "Numerics",
        },
      ],
    );
  } finally {
    artefacts.close();
    project.close();
    await rm(dir, { recursive: true, force: true });
    await rm(outside, { recursive: true, force: true });
  }
});

test("read returns any html in the project and refuses everything else", async () => {
  const dir = await scratchProject();
  const project = await openProject(dir);
  const artefacts = openArtefacts(project);
  try {
    await writeFile(path.join(dir, "page.html"), bareView);
    await writeFile(path.join(dir, "note.md"), "# Note\n");
    const { html, entry } = await artefacts.read("page.html");
    assert.equal(html, bareView);
    // A page without a metadata block opens as a view titled from its <title>, and opening leaves it as it was.
    assert.deepEqual({ type: entry.type, title: entry.title }, { type: "view", title: "Fit & envelope" });
    assert.equal(await readFile(path.join(dir, "page.html"), "utf8"), bareView);
    assert.equal(entry.kept, false);
    await assert.rejects(artefacts.read("note.md"), /Not an HTML file/);
    await assert.rejects(artefacts.read("../elsewhere.html"), /Outside the project/);
  } finally {
    artefacts.close();
    project.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("write saves an edit on the base it was made on, and hands back the disk copy when the file moved", async () => {
  const dir = await scratchProject();
  const project = await openProject(dir);
  const artefacts = openArtefacts(project);
  try {
    await writeFile(path.join(dir, "page.html"), bareView);
    const edited = bareView.replace("<svg>", "<!--annotated--><svg>");
    assert.equal(await artefacts.write("page.html", edited, bareView), edited);
    assert.equal(await readFile(path.join(dir, "page.html"), "utf8"), edited);
    // An agent rewrote the file meanwhile: the stale edit is refused and the disk copy comes back.
    const rewritten = "<p>agent rewrite</p>";
    await writeFile(path.join(dir, "page.html"), rewritten);
    assert.equal(await artefacts.write("page.html", edited, bareView), rewritten);
    assert.equal(await readFile(path.join(dir, "page.html"), "utf8"), rewritten);
    await assert.rejects(artefacts.write("note.md", "x", "x"), /Not an HTML file/);
    await assert.rejects(artefacts.write("../elsewhere.html", "x", "x"), /Outside the project/);
  } finally {
    artefacts.close();
    project.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("a write in .lilac/views is reported once it settles", async () => {
  const dir = await scratchProject();
  await mkdir(path.join(dir, ".lilac", "views"), { recursive: true });
  const project = await openProject(dir);
  const artefacts = openArtefacts(project);
  const changed: string[] = [];
  artefacts.onChange((relative) => changed.push(relative));
  try {
    const target = path.join(".lilac", "views", "sweep.html");
    await writeUntilSeen(path.join(dir, target), bareView, () => changed.includes(target));
    assert.ok(changed.includes(target));
    // Other files under .lilac (traces, the channel log) are not artefacts.
    assert.ok(changed.every(isArtefactPath));
  } finally {
    artefacts.close();
    project.close();
    await rm(dir, { recursive: true, force: true });
  }
});

// Synthetic scenario: the echo agent stands in for a real one and writes a view with a shell command,
// the way Claude Code would with its Write tool. No model and no key.
test("an echo agent writing an artefact shows up in the list and as a change", {
  timeout: 20_000,
}, async () => {
  const dir = await scratchProject();
  const fixtures = await mkdtemp(path.join(tmpdir(), "lilac-fixture-"));
  const fixture = path.join(fixtures, "fit.html");
  await writeFile(fixture, note("Envelope fit"));
  const project = await openProject(dir);
  const artefacts = openArtefacts(project);
  const changed: string[] = [];
  artefacts.onChange((relative) => changed.push(relative));
  const orchestrator = new Orchestrator(project, new Trace());
  try {
    const target = path.join("artefacts", "fit.html");
    await orchestrator.route(`@echo ! mkdir -p artefacts && cp '${fixture}' ${target}`);
    const deadline = Date.now() + 2000;
    while (!changed.includes(target) && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    assert.ok(changed.includes(target));
    const [entry] = await artefacts.list();
    assert.equal(entry?.path, target);
    assert.equal(entry?.title, "Envelope fit");
    assert.equal(entry?.createdBy, "Numerics");
  } finally {
    await orchestrator.close();
    artefacts.close();
    project.close();
    await rm(dir, { recursive: true, force: true });
    await rm(fixtures, { recursive: true, force: true });
  }
});

/** The two templates in the shipped `artefacts` skill, which agents copy. */
async function skillTemplates() {
  const skill = await readFile(new URL("../../skills/artefacts/SKILL.md", import.meta.url), "utf8");
  return [...skill.matchAll(/```html\n([\s\S]*?)```/g)].map((match) => match[1] ?? "");
}

test("the skill's templates are a valid note and a valid view", async () => {
  const [noteTemplate, viewTemplate] = await skillTemplates();
  const note = readMeta(noteTemplate ?? "", "file");
  const view = readMeta(viewTemplate ?? "", "file");
  assert.equal(note.type, "note");
  assert.equal(view.type, "view");
  for (const meta of [note, view]) {
    assert.match(meta.id ?? "", /^a-[a-z0-9]{6}$/);
    assert.ok(meta.createdBy && meta.createdAt && !Number.isNaN(Date.parse(meta.createdAt)));
  }
  // Every top-level block of the note carries an id, so later edits and highlights can anchor to it.
  const doc = /<article id="lilac-doc">([\s\S]*?)<\/article>/.exec(noteTemplate ?? "")?.[1] ?? "";
  const blocks = doc.split("\n").filter((line) => line.startsWith("<"));
  assert.ok(blocks.length > 0 && blocks.every((line) => /data-lilac-id="b\d+"/.test(line)));
});

// Synthetic scenario: an agent follows the skill and posts a view. The echo agent copies the skill's
// view template into `.lilac/views/`, which is what a real agent's Write tool would produce.
test("an echo agent posting a view from the skill lists it as a fresh view", {
  timeout: 20_000,
}, async () => {
  const dir = await scratchProject();
  const fixtures = await mkdtemp(path.join(tmpdir(), "lilac-fixture-"));
  const [, viewTemplate] = await skillTemplates();
  await writeFile(path.join(fixtures, "envelope.html"), viewTemplate ?? "");
  const project = await openProject(dir);
  const artefacts = openArtefacts(project);
  const changed: string[] = [];
  artefacts.onChange((relative) => changed.push(relative));
  const orchestrator = new Orchestrator(project, new Trace());
  try {
    const target = path.join(".lilac", "views", "envelope.html");
    await orchestrator.route(
      `@echo ! mkdir -p .lilac/views && cp '${path.join(fixtures, "envelope.html")}' ${target}`,
    );
    const deadline = Date.now() + 2000;
    while (!changed.includes(target) && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    assert.ok(changed.includes(target));
    const [entry] = await artefacts.list();
    assert.deepEqual(
      { path: entry?.path, type: entry?.type, kept: entry?.kept, title: entry?.title, by: entry?.createdBy },
      { path: target, type: "view", kept: false, title: "Envelope against damping", by: "Theory" },
    );
  } finally {
    await orchestrator.close();
    artefacts.close();
    project.close();
    await rm(dir, { recursive: true, force: true });
    await rm(fixtures, { recursive: true, force: true });
  }
});

test("the skill's examples are valid views that load only shipped libraries", async () => {
  const dir = new URL("../../skills/artefacts/examples/", import.meta.url);
  const files = (await readdir(dir)).filter((name) => name.endsWith(".html"));
  assert.ok(files.length > 0);
  for (const name of files) {
    const html = await readFile(new URL(name, dir), "utf8");
    assert.equal(readMeta(html, "file").type, "view");
    for (const [, lib] of html.matchAll(/lilac:lib\/([\w.-]+)/g)) {
      assert.match(lib ?? "", /^(artefact\.css|katex\.css|katex\.js|plotly\.js|d3\.js|mermaid\.js)$/);
    }
  }
});

test("a graph row's artefact opens, saves an edit, and may be bigger than a note", async () => {
  const dir = await scratchProject();
  const project = await openProject(dir);
  const artefacts = openArtefacts(project);
  try {
    const row = path.join(".lilac", "graphs", "reading", "artefacts", "attention.html");
    await mkdir(path.dirname(path.join(dir, row)), { recursive: true });
    await writeFile(path.join(dir, row), bareView);
    assert.equal((await artefacts.read(row)).html, bareView);
    // A converted paper carries its figures as data URIs, so the 2 MB limit for agent-written notes is lifted here.
    const big = `${bareView}<!--${"x".repeat(3 * 1024 * 1024)}-->`;
    assert.equal(await artefacts.write(row, big, bareView), big);
    await assert.rejects(artefacts.write("page.html", big, bareView), /over 2 MB/);
  } finally {
    artefacts.close();
    project.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("a change to a graph row's artefact is reported", async () => {
  const dir = await scratchProject();
  const row = path.join(".lilac", "graphs", "reading", "artefacts", "attention.html");
  await mkdir(path.dirname(path.join(dir, row)), { recursive: true });
  const project = await openProject(dir);
  const artefacts = openArtefacts(project);
  try {
    const seen: string[] = [];
    artefacts.onChange((relative) => seen.push(relative));
    await writeUntilSeen(path.join(dir, row), bareView, () => seen.includes(row));
    assert.ok(seen.includes(row));
  } finally {
    artefacts.close();
    project.close();
    await rm(dir, { recursive: true, force: true });
  }
});
