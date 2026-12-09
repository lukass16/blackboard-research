import assert from "node:assert/strict";
import { test } from "node:test";
import { parseDiff } from "./diff.js";

const SAMPLE = `diff --git a/a.py b/a.py
index 111..222 100644
--- a/a.py
+++ b/a.py
@@ -1,3 +1,3 @@
 keep
-old
+new
 tail
diff --git a/img.png b/img.png
new file mode 100644
Binary files /dev/null and b/img.png differ`;

test("a unified diff becomes files, hunks and numbered lines", () => {
  const [py, png] = parseDiff(SAMPLE);
  assert.equal(py.path, "a.py");
  assert.deepEqual([py.added, py.removed], [1, 1]);
  assert.deepEqual(
    py.hunks[0].lines.map((line) => [line.kind, line.oldNo, line.newNo]),
    [
      ["ctx", 1, 1],
      ["del", 2, undefined],
      ["add", undefined, 2],
      ["ctx", 3, 3],
    ],
  );
  assert.equal(png.path, "img.png");
  assert.equal(png.binary, true);
});

test("an empty diff has no files", () => {
  assert.deepEqual(parseDiff(""), []);
});
