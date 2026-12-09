import assert from "node:assert/strict";
import { test } from "node:test";
import { parseCorePort } from "./port.js";
import { CORE_PORT } from "./protocol.js";

test("the port comes from the flag, then the env, then the default", () => {
  assert.deepEqual(parseCorePort(["/p"], {}), { port: CORE_PORT, rest: ["/p"] });
  assert.deepEqual(parseCorePort(["/p"], { LILAC_CORE_PORT: "4300" }), { port: 4300, rest: ["/p"] });
  assert.deepEqual(parseCorePort(["--port", "4301", "/p"], { LILAC_CORE_PORT: "4300" }), {
    port: 4301,
    rest: ["/p"],
  });
});

test("a bad port is refused", () => {
  assert.throws(() => parseCorePort(["--port", "nope"], {}), /Invalid core port/);
  assert.throws(() => parseCorePort([], { LILAC_CORE_PORT: "70000" }), /Invalid core port/);
});
