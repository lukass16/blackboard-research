import assert from "node:assert/strict";
import { test } from "node:test";
import { parseCoreAddress } from "@lilac/core/protocol";
import { resolveCoreUrl } from "./core-url.js";

test("a port or a loopback address is accepted, anything else is not", () => {
  assert.equal(parseCoreAddress("4281"), "ws://127.0.0.1:4281");
  assert.equal(parseCoreAddress("ws://localhost:4281/"), "ws://localhost:4281");
  assert.equal(parseCoreAddress("ws://example.com:4281"), undefined);
  assert.equal(parseCoreAddress("99999"), undefined);
});

test("shell beats the page address, which beats the saved choice, then the default", () => {
  assert.equal(
    resolveCoreUrl({ shell: "ws://127.0.0.1:5000", search: "?core=4281", saved: "4282" }),
    "ws://127.0.0.1:5000",
  );
  assert.equal(resolveCoreUrl({ search: "?core=4281", saved: "4282" }), "ws://127.0.0.1:4281");
  assert.equal(resolveCoreUrl({ search: "", saved: "4282" }), "ws://127.0.0.1:4282");
  assert.equal(resolveCoreUrl({ search: "?core=evil.com", saved: null }), "ws://127.0.0.1:4280");
});
