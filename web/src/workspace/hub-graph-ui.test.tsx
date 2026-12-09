import assert from "node:assert/strict";
import { test } from "node:test";
import type { ChannelTopology } from "@lilac/core/protocol";
import { CENTRAL_TOPOLOGY, cutLink, toggleLink } from "@lilac/core/topology";
import { renderToStaticMarkup } from "react-dom/server";
import { HubGraph } from "./HubGraph.js";

const members = [
  { name: "Lead", role: "Coordinator", harness: "Claude", color: "#111", coordinator: true, active: false },
  { name: "Theory", role: "Theory", harness: "Codex", color: "#222", coordinator: false, active: false },
  { name: "Numerics", role: "Numerics", harness: "Claude", color: "#333", coordinator: false, active: false },
];

function graph(topology: ChannelTopology) {
  return renderToStaticMarkup(
    <HubGraph
      members={members}
      subagents={[]}
      addressees={["Theory"]}
      flows={[]}
      links={[]}
      topology={topology}
      onTopology={() => {}}
      onSelectMember={() => {}}
      onSelectSubagent={() => {}}
    />,
  );
}

test("the graph draws the layout control and only the lines that layout allows", () => {
  const central = graph(CENTRAL_TOPOLOGY);
  assert.match(central, /role="radiogroup"/);
  assert.match(central, /aria-label="Who can talk"/);
  assert.match(central, /aria-checked="true"[^>]*>Central/);
  assert.match(central, /tabindex="-1"[^>]*>Full/);
  assert.equal(central.match(/class="edge speak"/g)?.length, 2);

  const full = graph({ mode: "full", links: [] });
  assert.equal(full.match(/class="edge speak"/g)?.length, 3);

  const custom = graph({ mode: "custom", links: [{ from: "Theory", to: "Numerics" }] });
  assert.match(custom, /Cut link between Theory and Numerics/);
  assert.match(custom, /aria-label="Link Theory"/);
  assert.match(custom, /aria-label="Link Numerics"/);
  assert.equal(custom.match(/class="edge speak"/g)?.length, 1);

  const added = toggleLink([], "Lead", "Theory");
  const withLead = graph({ mode: "custom", links: added });
  assert.match(withLead, /Cut link between Lead and Theory/);

  const gone = graph({ mode: "custom", links: cutLink(added, "Theory", "Lead") });
  assert.equal(gone.includes("Cut link"), false);
  assert.equal(gone.match(/class="edge speak"/g)?.length ?? 0, 0);
});

test("a directed link draws an arrow", () => {
  const html = graph({
    mode: "custom",
    links: [{ from: "Theory", to: "Numerics", directed: true }],
  });
  assert.match(html, /class="edge speak directed"/);
  assert.match(html, /marker-end="url\(#hub-arrow\)"/);
});
