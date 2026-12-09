import assert from "node:assert/strict";
import { test } from "node:test";
import { fileTree, visibleTreePaths } from "./FileTree";

test("a non-empty project list always produces explorer roots below Changes", () => {
  const roots = fileTree(["notes/intro.md", "src/run.py", "README.md"]);
  assert.ok(roots.length >= 2);
  assert.ok(roots.some((node) => node.path === "notes"));
  assert.ok(roots.some((node) => node.path === "README.md"));
});

test("NOTES.md is an ordinary workspace file, in normal sort order", () => {
  assert.deepEqual(
    fileTree(["README.md", "NOTES.md", "note.md"]).map((node) => node.path),
    ["note.md", "NOTES.md", "README.md"],
  );
});

test("a trailing slash is a folder, and a directory symlink is a folder while a broken link stays a file", () => {
  assert.deepEqual(fileTree(["nested/"]), [{ name: "nested", path: "nested", children: [], folder: true }]);
  assert.deepEqual(fileTree(["broken", "real/sub/a.txt"], [], ["broken", "linkdir"]), [
    { name: "linkdir", path: "linkdir", children: [], folder: true, symlink: true },
    {
      name: "real",
      path: "real",
      children: [
        {
          name: "sub",
          path: "real/sub",
          children: [{ name: "a.txt", path: "real/sub/a.txt", children: [] }],
        },
      ],
    },
    { name: "broken", path: "broken", children: [], symlink: true },
  ]);
});

test("visible rows hide the children of a closed folder", () => {
  const roots = fileTree(["src/run.py", "note.md"]);
  assert.deepEqual(
    visibleTreePaths(roots, () => false),
    ["src", "note.md"],
  );
  const open = visibleTreePaths(roots, (path) => path === "src");
  assert.deepEqual(open, ["src", "src/run.py", "note.md"]);
});

test("fileTree nests folders ahead of files", () => {
  assert.deepEqual(fileTree(["src/run.py", "note.md", "src/lib/util.py"]), [
    {
      name: "src",
      path: "src",
      children: [
        {
          name: "lib",
          path: "src/lib",
          children: [{ name: "util.py", path: "src/lib/util.py", children: [] }],
        },
        { name: "run.py", path: "src/run.py", children: [] },
      ],
    },
    { name: "note.md", path: "note.md", children: [] },
  ]);
});
