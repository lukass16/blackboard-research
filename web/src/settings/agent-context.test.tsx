import assert from "node:assert/strict";
import { test } from "node:test";
import type { AgentAnalysis } from "@lilac/core/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { ContextView } from "./AgentContext";

const analysis: AgentAnalysis = {
  agent: "Lead",
  harness: "claude-code",
  live: true,
  estimated: true,
  totalTokens: 1000,
  windowTokens: 200_000,
  windowEstimated: false,
  categories: [
    {
      id: "conversation",
      label: "Conversation",
      tokens: 750,
      share: 0.75,
      items: [{ label: "user", tokens: 750 }],
    },
    { id: "profile", label: "Profile", tokens: 250, share: 0.25 },
  ],
  skills: [{ name: "graph", description: "Edit graphs", kind: "assigned", tokens: 120 }],
  busy: false,
};

test("the context view is a donut with the total, a name and percent legend, a folded skills row, and Dream", () => {
  const html = renderToStaticMarkup(<ContextView analysis={analysis} dreaming={false} onDream={() => {}} />);
  assert.match(html, />0\.5%</);
  assert.match(html, /1k of 200k tokens/);
  assert.match(html, /<circle/);
  assert.match(html, /Conversation/);
  assert.match(html, /0\.4%/);
  // Skills start folded: the count shows, the table does not.
  assert.match(html, /Skills \(1\)/);
  assert.doesNotMatch(html, /Edit graphs/);
  assert.match(html, />Dream</);
  assert.match(html, /Never dreamed/);
  assert.equal(html.includes("disabled"), false);
});

test("the last dream is one line: how long ago, and tokens before and after", () => {
  const now = 10 * 3_600_000;
  const html = renderToStaticMarkup(
    <ContextView
      analysis={{
        ...analysis,
        lastDream: { at: now - 3 * 3_600_000, backup: "", beforeTokens: 4400, afterTokens: 2300 },
      }}
      dreaming={false}
      onDream={() => {}}
      now={now}
    />,
  );
  assert.match(html, /Last dream 3h ago · 4\.4k to 2\.3k tokens/);
});

test("Dream is disabled while the agent is busy or dreaming", () => {
  const busy = renderToStaticMarkup(
    <ContextView analysis={{ ...analysis, busy: true }} dreaming={false} onDream={() => {}} />,
  );
  assert.match(busy, /<button[^>]*disabled[^>]*>Dream</);
  const dreaming = renderToStaticMarkup(<ContextView analysis={analysis} dreaming onDream={() => {}} />);
  assert.match(dreaming, /Dreaming/);
});
