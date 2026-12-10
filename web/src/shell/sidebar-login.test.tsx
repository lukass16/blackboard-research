import assert from "node:assert/strict";
import { test } from "node:test";
import type { RosterMember } from "@lilac/core/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import type { Core } from "../core";
import { PlanLoginProvider } from "../plan-login";
import { AgentsPane } from "./Sidebar";

const offlineCore = {
  call: async () => [],
  on: () => () => {},
} as Core;

const roster: RosterMember[] = [
  {
    name: "Theory",
    role: "lead",
    harness: "codex",
    color: "#888",
    coordinator: true,
  },
  { name: "Numerics", role: "worker", harness: "codex", color: "#777", coordinator: false },
];

test("sidebar rows show no login mark until the login status is known", () => {
  const html = renderToStaticMarkup(
    <PlanLoginProvider core={offlineCore}>
      <AgentsPane
        members={roster}
        focusedAgent="Theory"
        trace={[]}
        onSelectAgent={() => {}}
        onPlanLogin={() => {}}
      />
    </PlanLoginProvider>,
  );
  assert.doesNotMatch(html, /login-indicator/);
  assert.match(html, /Theory/);
  assert.match(html, /class="lead-badge">lead</);
  assert.match(html, /agent-row-hit/);
});
