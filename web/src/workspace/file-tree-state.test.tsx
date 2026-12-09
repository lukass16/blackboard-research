import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { FileTree, fileTree } from "./FileTree";
import {
  absoluteProjectPath,
  ancestorFolders,
  encodeTreeDrag,
  loadExpanded,
  parseExpanded,
  parseTreeDrag,
  pickTreeRow,
  saveExpanded,
  toggleFolder,
} from "./file-tree-state";

// A stand-in for the browser's localStorage, which Node does not have.
const storage = new Map<string, string>();
beforeEach(() => {
  storage.clear();
  Object.assign(globalThis, {
    localStorage: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => void storage.set(key, value),
      removeItem: (key: string) => void storage.delete(key),
    },
  });
});
afterEach(() => Reflect.deleteProperty(globalThis, "localStorage"));

const files = ["README.md", "notes/intro.md", "src/lib/util.py", "src/run.py"];
const render = (props: Partial<Parameters<typeof FileTree>[0]> = {}) =>
  renderToStaticMarkup(<FileTree projectId="/p" files={files} onOpen={() => {}} {...props} />);

test("a project opens with every folder collapsed: top-level entries only, no children rendered", () => {
  const html = render();
  assert.match(html, />notes</);
  assert.match(html, />src</);
  assert.match(html, />README\.md</);
  for (const hidden of ["intro.md", "lib", "run.py", "util.py"])
    assert.doesNotMatch(html, new RegExp(`>${hidden}<`));
  assert.doesNotMatch(html, /aria-expanded="true"/);
});

test("the user's saved expansion is restored for that project only", () => {
  saveExpanded("/p", new Set(["src", "src/lib"]));
  const html = render();
  assert.match(html, />run\.py</);
  assert.match(html, />util\.py</);
  // `notes` was never opened.
  assert.doesNotMatch(html, />intro\.md</);
  // Another project with the same folders still starts collapsed.
  assert.doesNotMatch(render({ projectId: "/other" }), />run\.py</);
});

test("saved expansion round-trips, and a damaged value means nothing is open", () => {
  saveExpanded("/p", new Set(["b", "a"]));
  assert.deepEqual([...loadExpanded("/p")], ["a", "b"]);
  assert.deepEqual([...loadExpanded("/missing")], []);
  assert.deepEqual([...parseExpanded("{not json")], []);
  assert.deepEqual([...parseExpanded('{"a":1}')], []);
  assert.deepEqual([...parseExpanded('["a", 3, "b"]')], ["a", "b"]);
});

test("only the path to a revealed file opens, and nothing is saved for it", () => {
  const html = render({ reveal: { path: "src/lib/util.py" } });
  assert.match(html, />util\.py</);
  assert.match(html, />lib</);
  // Siblings of the path stay closed: `notes` stays collapsed. `src/run.py` is a child of an open folder.
  assert.doesNotMatch(html, />intro\.md</);
  assert.deepEqual([...loadExpanded("/p")], []);
});

test("a search opens the folders holding the matches", () => {
  const html = render({ files: ["src/lib/util.py"], query: "util" });
  assert.match(html, />util\.py</);
});

test("ancestorFolders lists the folders on the way to a file", () => {
  assert.deepEqual(ancestorFolders("a/b/c.md"), ["a", "a/b"]);
  assert.deepEqual(ancestorFolders("c.md"), []);
});

test("toggling opens a folder, closes it again, and closes a revealed one for good", () => {
  const none = { expanded: new Set<string>(), revealed: new Set<string>() };
  const opened = toggleFolder(none, "src");
  assert.deepEqual([...opened.expanded], ["src"]);
  assert.deepEqual([...toggleFolder(opened, "src").expanded], []);
  const revealed = { expanded: new Set(["src"]), revealed: new Set(["src", "src/lib"]) };
  const closed = toggleFolder(revealed, "src/lib");
  assert.deepEqual([...closed.revealed], ["src"]);
  assert.deepEqual([...closed.expanded], ["src"]);
});

test("the tree has no ignored-files switch and asks the core for nothing until a folder opens", () => {
  const asked: Array<string | undefined> = [];
  const html = render({
    listIgnored: async (dir) => {
      asked.push(dir);
      return [];
    },
  });
  assert.doesNotMatch(html, /ignored files/i);
  assert.deepEqual(asked, []);
});

test("ignored entries join the tree, flagged: loose files, unopened folders, and their plain parents", () => {
  const tree = fileTree(
    ["results/summary.md"],
    [
      { path: "outputs", dir: true },
      { path: "results/plot.png", dir: false },
    ],
  );
  assert.deepEqual(tree, [
    { name: "outputs", path: "outputs", children: [], ignored: true, folder: true },
    {
      name: "results",
      path: "results",
      children: [
        { name: "plot.png", path: "results/plot.png", children: [], ignored: true },
        { name: "summary.md", path: "results/summary.md", children: [] },
      ],
    },
  ]);
  // Opened later: the folder's children arrive as more entries and nest under it.
  const opened = fileTree(
    [],
    [
      { path: "outputs", dir: true },
      { path: "outputs/run1", dir: true },
    ],
  );
  assert.equal(opened[0].children[0].path, "outputs/run1");
});

test("a directory symlink renders as a collapsed folder with a link mark, and a broken symlink stays a file", () => {
  const html = render({ files: ["README.md", "broken"], symlinks: ["linkdir", "broken"] });
  assert.match(html, /aria-expanded="false"[^>]*data-symlink="true"/);
  assert.match(html, />linkdir</);
  assert.match(html, /data-symlink="true"[^>]*>[\s\S]*?>broken</);
  assert.equal(html.match(/aria-expanded/g)?.length, 1);
});

test("rows are draggable so a selection can be dropped on the composer", () => {
  const html = render();
  assert.match(html, /draggable="true"[^>]*>[\s\S]*README\.md/);
  assert.match(html, /draggable="true"[^>]*>[\s\S]*notes/);
});

test("a click replaces the selection, a toggle adds and removes, and shift takes the visible span", () => {
  const visible = ["README.md", "notes", "src", "src/run.py"];
  const one = pickTreeRow(undefined, "src", visible, { toggle: false, range: false });
  assert.deepEqual(one, { paths: ["src"], anchor: "src" });
  const added = pickTreeRow(one, "README.md", visible, { toggle: true, range: false });
  assert.deepEqual(added.paths, ["src", "README.md"]);
  const removed = pickTreeRow(added, "src", visible, { toggle: true, range: false });
  assert.deepEqual(removed.paths, ["README.md"]);
  const ranged = pickTreeRow(one, "src/run.py", visible, { toggle: false, range: true });
  assert.deepEqual(ranged, { paths: ["src", "src/run.py"], anchor: "src" });
  assert.deepEqual(pickTreeRow(undefined, "missing", visible, { toggle: false, range: true }), {
    paths: ["missing"],
    anchor: "missing",
  });
});

test("a tree drag carries the row, or the whole selection when that row is in it, as absolute paths", () => {
  const file = { path: "src/run.py", folder: false };
  const folder = { path: "notes", folder: true };
  assert.deepEqual(encodeTreeDrag(file, [folder], "/lab"), [{ path: "/lab/src/run.py", folder: false }]);
  assert.deepEqual(encodeTreeDrag(file, [folder, file], "/lab"), [
    { path: "/lab/notes", folder: true },
    { path: "/lab/src/run.py", folder: false },
  ]);
  assert.equal(absoluteProjectPath("C:\\lab\\", "src/run.py"), "C:\\lab\\src\\run.py");
  const raw = JSON.stringify(encodeTreeDrag(folder, [folder, file], "/lab"));
  assert.deepEqual(parseTreeDrag(raw), [
    { path: "/lab/notes", folder: true },
    { path: "/lab/src/run.py", folder: false },
  ]);
  assert.deepEqual(parseTreeDrag("nope"), []);
  assert.deepEqual(
    parseTreeDrag(JSON.stringify([{ path: "ok", folder: false }, { path: "", folder: false }, 3])),
    [{ path: "ok", folder: false }],
  );
});
