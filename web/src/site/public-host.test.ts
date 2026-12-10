import assert from "node:assert/strict";
import { test } from "node:test";
import { showsDemo } from "./public-host";

test("/demo/ opens the demo and /app/ the workspace, on any host", () => {
  assert.equal(showsDemo({ pathname: "/demo/", search: "" }), true);
  assert.equal(showsDemo({ pathname: "/demo", search: "" }), true);
  assert.equal(showsDemo({ pathname: "/demo/index.html", search: "" }), true);
  assert.equal(showsDemo({ pathname: "/app/", search: "" }), false);
  assert.equal(showsDemo({ pathname: "/app/", search: "?workspace=1" }), false);
  assert.equal(showsDemo({ pathname: "/app/", search: "?env=dev&project=x" }), false);
  assert.equal(showsDemo({ pathname: "/demos/", search: "" }), false);
});

test("?demo= still picks either one, and old demo deep links keep the demo", () => {
  assert.equal(showsDemo({ pathname: "/", search: "?demo=1" }), true);
  assert.equal(showsDemo({ pathname: "/app/", search: "?demo=1" }), true);
  assert.equal(showsDemo({ pathname: "/demo/", search: "?demo=0" }), false);
  assert.equal(showsDemo({ pathname: "/app/", search: "?state=analyze" }), true);
});
