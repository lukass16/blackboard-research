import assert from "node:assert/strict";
import { test } from "node:test";
import type { GraphSummary } from "@lilac/core/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { ContextView } from "../settings/AgentContext";
import { GraphThumb } from "./AgentGraphs";

const graph: GraphSummary = {
  name: "personal:ideas",
  items: 1,
  backlog: 0,
  about: "",
  newest: "2026-11-24",
  timeline: [1, 0, 3, 2],
};

test("a graph thumbnail names the graph, counts its rows and draws when they were added", () => {
  const html = renderToStaticMarkup(<GraphThumb graph={graph} />);
  assert.match(html, /ideas/);
  assert.doesNotMatch(html, /personal:/);
  assert.match(html, />1 row</);
  assert.equal(html.match(/<rect/g)?.length, 4);
});

test("the Context tab shows the graph thumbnails above the skills", () => {
  const html = renderToStaticMarkup(
    <ContextView
      analysis={{
        agent: "Lead",
        harness: "claude-code",
        live: true,
        estimated: true,
        totalTokens: 10,
        windowTokens: 100,
        windowEstimated: false,
        categories: [],
        skills: [{ name: "graph", description: "Edit graphs", kind: "assigned", tokens: 1 }],
        busy: false,
      }}
      dreaming={false}
      onDream={() => {}}
      graphs={<GraphThumb graph={graph} />}
    />,
  );
  assert.ok(html.indexOf("ideas") > 0 && html.indexOf("ideas") < html.indexOf("Skills ("));
});
