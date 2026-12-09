import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { ToolReport } from "./bridge";
import { AgentStatusMarks } from "./Tools";

const TOOLS: ToolReport[] = [
  {
    id: "claude",
    label: "Claude Code",
    installed: true,
    loggedIn: true,
    login: "claude",
  },
  {
    id: "codex",
    label: "Codex",
    installed: true,
    loggedIn: false,
    login: "codex",
  },
  {
    id: "opencode",
    label: "OpenCode",
    installed: true,
    loggedIn: null,
  },
];

test("home agent marks are compact dots and checks, not install rows", () => {
  const html = renderToStaticMarkup(<AgentStatusMarks tools={TOOLS} />);
  assert.equal(html.includes("Claude"), false);
  assert.equal(html.includes("Codex"), false);
  assert.match(html, />Blackboard</);
  assert.equal(html.includes("OpenCode"), false);
  assert.match(html, /home-agent-mark ready/);
  assert.equal(html.includes("Optional agents"), false);
  assert.equal(html.includes("Copy install"), false);
});
