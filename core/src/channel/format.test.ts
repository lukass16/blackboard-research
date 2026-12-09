import assert from "node:assert/strict";
import { test } from "node:test";
import type { RosterMember } from "../protocol.js";
import { agentLines, editLines, renderAnsi, toolLines, userLines } from "./format.js";

const roster: RosterMember[] = [
  { name: "Lead", role: "Coordinator", harness: "claude-code", color: "#e6e6e6", coordinator: true },
  { name: "Theory", role: "Theory", harness: "codex", color: "#8eb4d4", coordinator: false },
];

const ESC = String.fromCharCode(27);

function plain(text: string) {
  return text
    .split(ESC)
    .map((part, index) => (index === 0 ? part : part.replace(/^\[[0-9;]*m/, "")))
    .join("");
}

test("code lines are a prompt, a colored name, and an indented tool", () => {
  const user = renderAnsi(userLines("check the envelope", "Lead", roster));
  assert.match(plain(user), /> to @Lead\n> check the envelope/);
  assert.ok(user.includes(`${ESC}[38;2;230;230;230m@Lead`));

  const agent = renderAnsi(
    agentLines("Lead", "The step stays under 2/γ.", { color: "#e6e6e6", to: "Theory", roster }),
  );
  assert.match(plain(agent), /● Lead {2}to @Theory\nThe step stays under 2\/γ\./);
  assert.ok(agent.includes(`${ESC}[38;2;230;230;230mLead`));
  assert.equal(plain(agent).includes("[task"), false);

  const tool = plain(renderAnsi(toolLines("Read(src/fit.py)", "the bound")));
  assert.match(tool, /⏺ Read\(src\/fit\.py\)\n {2}the bound/);

  assert.equal(plain(renderAnsi(editLines("NOTES.md", 2, 1))), "⏺ Edit(NOTES.md) +2 -1");
});
