import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_SERVER } from "../../remote/account.js";
import { controlPlane } from "../../remote/api.js";
import { nodeFetch } from "../../remote/net.js";
import { startFakeGraphs } from "../fake-graphs.test-helper.js";
import { agentBlock, giveToAgent } from "./handoff.js";

test("the block names the graph and the guide, holds no real token, and names a server only when it is not the default", () => {
  const block = agentBlock("notes", DEFAULT_SERVER);
  assert.match(block, /npx -y lilac-graph guide/);
  assert.match(block, /^export LILAC_GRAPH=notes$/m);
  assert.match(block, /LILAC_API_TOKEN=lilac_at_\.\.\./);
  assert.ok(!block.includes("LILAC_SERVER"));
  assert.match(
    agentBlock("notes", "http://127.0.0.1:8787"),
    /^export LILAC_SERVER=http:\/\/127\.0\.0\.1:8787$/m,
  );
});

test("giveToAgent makes a one-graph token and puts it in the block; a graph the account lacks is refused", async () => {
  const server = await startFakeGraphs();
  server.seed("notes", [{ id: "a", list: "items", content: "---\n---\n", columns: {} }]);
  const api = controlPlane({ server: server.origin, token: "token-test", fetch: nodeFetch });
  const block = await giveToAgent(api, "notes", server.origin);
  assert.deepEqual(server.made.length, 1);
  assert.ok(block.includes(`export LILAC_API_TOKEN=${server.made[0]}`));
  assert.match(block, /^export LILAC_GRAPH=notes$/m);
  assert.doesNotMatch(block, /paste the token/);
  await assert.rejects(giveToAgent(api, "missing", server.origin), /forbidden/);
  assert.equal(server.made.length, 1);
  await server.close();
});
