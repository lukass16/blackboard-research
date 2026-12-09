import assert from "node:assert/strict";
import { test } from "node:test";
import type { AgentProposal } from "@lilac/core/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { AppContext, type AppData } from "./app-context";
import { ProposalCard } from "./ProposalCard";

const proposal = (status: AgentProposal["status"]): AgentProposal => ({
  id: "p1",
  by: "Lead",
  at: 1,
  status,
  draft: { name: "Checker", role: "Checks derivations", harness: "codex", color: "#3dff8a" },
  skills: ["project/derive-check"],
  graphs: ["papers"],
  reason: "Derivations need a second look.",
});

const paint = (status: AgentProposal["status"], id = "p1") =>
  renderToStaticMarkup(
    <AppContext
      value={
        {
          roster: [],
          agentProposals: [proposal(status)],
          answerProposal: async () => {},
        } as unknown as AppData
      }
    >
      <ProposalCard id={id} />
    </AppContext>,
  );

test("a waiting proposal shows the agent, its chips, and the three answers", () => {
  const html = paint("pending");
  for (const text of [
    "Checker",
    "Checks derivations",
    "Codex",
    "derive-check",
    "papers",
    "Create",
    "Edit",
    "Dismiss",
  ])
    assert.ok(html.includes(text), text);
});

test("an answered proposal shows what happened and no buttons", () => {
  const created = paint("created");
  assert.ok(created.includes("Created"));
  assert.ok(!created.includes("Dismiss"));
  assert.ok(paint("dismissed").includes("Dismissed"));
});

test("an unknown proposal paints nothing", () => {
  assert.equal(paint("pending", "other"), "");
});
