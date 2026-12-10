import assert from "node:assert/strict";
import { test } from "node:test";
import { showsDemo } from "./public-host";

test("the public site opens the demo; the workspace and hosted projects stay reachable", () => {
  assert.equal(showsDemo({ hostname: "blackboard-research.com", search: "" }), true);
  assert.equal(showsDemo({ hostname: "d111111abcdef8.cloudfront.net", search: "" }), true);
  assert.equal(showsDemo({ hostname: "blackboard-research.com", search: "?workspace=1" }), false);
  assert.equal(showsDemo({ hostname: "blackboard-research.com", search: "?env=dev&project=x" }), false);
  assert.equal(showsDemo({ hostname: "localhost", search: "" }), false);
  assert.equal(showsDemo({ hostname: "localhost", search: "?demo=1&state=3" }), true);
  assert.equal(showsDemo({ hostname: "blackboard-research.com", search: "?demo=0" }), false);
});
