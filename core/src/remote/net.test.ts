import assert from "node:assert/strict";
import { test } from "node:test";
import { protocolProblem, websocketUrl } from "./api.js";
import { proxyFor } from "./net.js";

test("HTTPS_PROXY is used unless NO_PROXY names the host", () => {
  const env = { HTTPS_PROXY: "http://proxy:3128", NO_PROXY: "localhost,.yale.edu" };
  assert.equal(proxyFor("https://api.lilac-research.com", env), "http://proxy:3128");
  assert.equal(proxyFor("wss://api.lilac-research.com/v1/worker/connect", env), "http://proxy:3128");
  assert.equal(proxyFor("https://lilac.yale.edu", env), undefined);
  assert.equal(proxyFor("http://localhost:4000", env), undefined);
  assert.equal(proxyFor("https://api.lilac-research.com", {}), undefined);
  assert.equal(proxyFor("https://x.org", { https_proxy: "http://p:1", no_proxy: "*" }), undefined);
});

test("websocket addresses share the server's origin", () => {
  assert.equal(
    websocketUrl("https://api.lilac-research.com", "/v1/worker/connect"),
    "wss://api.lilac-research.com/v1/worker/connect",
  );
  assert.equal(websocketUrl("http://localhost:4000", "/v1/x"), "ws://localhost:4000/v1/x");
});

test("a protocol version outside the server's range is reported", () => {
  const meta = { service: "s", apiVersion: 1, protocol: { current: 3, min: 2 }, siteUrl: "" };
  assert.match(protocolProblem(meta, 1) ?? "", /too old/);
  assert.equal(protocolProblem(meta, 2), undefined);
  assert.match(protocolProblem(meta, 4) ?? "", /newer/);
});
