import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import type { TraceEvent } from "@lilac/core/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import type { Core } from "../core";
import { PlanLoginProvider } from "../plan-login";
import { themeColor } from "../theme-color";
import { AgentsPane, ArtefactsPane, FilesPane, KnowledgePane } from "./Sidebar";

const trace: TraceEvent[] = [
  { seq: 0, time: 1, agent: "echo", kind: "prompt", text: "go" },
  {
    seq: 1,
    time: 2,
    agent: "echo",
    kind: "update",
    update: {
      sessionUpdate: "tool_call",
      toolCallId: "t",
      title: "Read",
      kind: "read",
      status: "in_progress",
      rawInput: { file_path: "paper.pdf" },
    },
  },
];

test("a working agent row shows the live line, and an idle agent does not", () => {
  const offlineCore = { call: async () => [], on: () => () => {} } as Core;
  const html = renderToStaticMarkup(
    <PlanLoginProvider core={offlineCore}>
      <AgentsPane
        members={[
          { name: "echo", role: "Echo", harness: "claude-code", color: "#fff", coordinator: true },
          { name: "idle", role: "Idle", harness: "claude-code", color: "#fff", coordinator: false },
        ]}
        focusedAgent="echo"
        trace={trace}
        colors={{ echo: "#fff" }}
        onSelectAgent={() => {}}
      />
    </PlanLoginProvider>,
  );
  assert.match(html, /Reading paper\.pdf/);
  assert.equal(html.includes("Idle"), false);
  assert.equal(html.includes("is working"), false);
});

test("agent rows do not show the addressee hover hint", () => {
  const offlineCore = { call: async () => [], on: () => () => {} } as Core;
  const html = renderToStaticMarkup(
    <PlanLoginProvider core={offlineCore}>
      <AgentsPane
        members={[
          { name: "echo", role: "Echo", harness: "claude-code", color: "#fff", coordinator: true },
          { name: "mirror", role: "Echo", harness: "claude-code", color: "#eee", coordinator: false },
        ]}
        focusedAgent="echo"
        trace={[]}
        onSelectAgent={() => {}}
        onEditAgent={() => {}}
      />
    </PlanLoginProvider>,
  );
  assert.equal(html.includes("Click to message"), false);
  assert.match(html, /aria-label="Select agent echo"/);
});

test("one agent leaves the pane to the window launcher: no search, no list to pick from", () => {
  const offlineCore = { call: async () => [], on: () => () => {} } as Core;
  const html = renderToStaticMarkup(
    <PlanLoginProvider core={offlineCore}>
      <AgentsPane
        members={[
          { name: "Blackboard", role: "Lead", harness: "claude-code", color: "#fff", coordinator: true },
        ]}
        focusedAgent="Blackboard"
        trace={[]}
        onSelectAgent={() => {}}
        onEditAgents={() => {}}
        launcher={<button type="button">Open window</button>}
      />
    </PlanLoginProvider>,
  );
  assert.match(html, /Open window/);
  assert.equal(html.includes("Search agents"), false);
  assert.equal(html.includes("Select agent Blackboard"), false);
  assert.equal(html.includes("Edit agents"), false);
});

test("the agents header offers a new agent, and six agents do not block it", () => {
  const offlineCore = { call: async () => [], on: () => () => {} } as Core;
  const members = ["Lead", "Theory", "Numerics", "Reviewer", "Proofs", "Scribe"].map((name, index) => ({
    name,
    role: name,
    harness: "claude-code" as const,
    color: "#fff",
    coordinator: index === 0,
  }));
  const html = renderToStaticMarkup(
    <PlanLoginProvider core={offlineCore}>
      <AgentsPane
        members={members}
        focusedAgent="Lead"
        trace={[]}
        onSelectAgent={() => {}}
        onEditAgent={() => {}}
        onEditAgents={() => {}}
      />
    </PlanLoginProvider>,
  );
  // Roster editing lives in the Agents window; the sidebar has one quiet way to open it.
  assert.match(html, /aria-label="Edit agents"/);
  assert.doesNotMatch(html, /aria-label="New agent"|Refresh|Not saved/);
  assert.match(html, /aria-label="Configure agent Lead"/);
  // The six-agent guidance lives in the edit modal, not the sidebar.
  assert.doesNotMatch(html, /We recommend at most 6 agents per project/);
});

const artefacts = [
  {
    path: "artefacts/envelope-fit.html",
    type: "note" as const,
    title: "Envelope fit",
    createdBy: "Numerics",
    modifiedAt: Date.now(),
    kept: true,
  },
  { path: ".lilac/views/fresh.html", type: "view" as const, title: "Fresh view", modifiedAt: 0, kept: false },
];

test("artefacts have their own section, and their files leave the Files tree", () => {
  const files = renderToStaticMarkup(
    <FilesPane
      project="demo"
      files={["artefacts/envelope-fit.html", "artefacts/data.csv", "notes.md"]}
      artefacts={artefacts}
      onOpenFile={() => {}}
    />,
  );
  // Files is only the tree: no artefact rows, and the grouped file is gone from it.
  assert.equal(files.includes("artefact-line"), false);
  assert.equal(files.includes("envelope-fit.html</span>"), false);
  // The folder stays in the tree for its other files (data.csv).
  assert.match(files, /<span class="tree-name">artefacts<\/span>/);

  const section = renderToStaticMarkup(
    <ArtefactsPane artefacts={artefacts} activeFile="artefacts/envelope-fit.html" onOpenFile={() => {}} />,
  );
  assert.match(section, /artefact-line active[^>]*>.*Envelope fit.*Numerics · now/);
  // A fresh view an agent just wrote is listed too, kept or not.
  assert.match(section, /Fresh view/);
  assert.match(
    renderToStaticMarkup(<ArtefactsPane artefacts={[]} onOpenFile={() => {}} />),
    /No artefacts yet/,
  );
});

// The roster the agent graph draws (the core's default roster for a project without [[agent]] tables).
const graphRoster = [
  { name: "Lead", role: "Coordinator", harness: "claude-code" as const, color: "#e6e6e6", coordinator: true },
  { name: "Theory", role: "Theory", harness: "codex" as const, color: "#8eb4d4", coordinator: false },
  {
    name: "Numerics",
    role: "Numerics",
    harness: "claude-code" as const,
    color: "#9cbe9a",
    coordinator: false,
  },
  { name: "Reviewer", role: "Reviewer", harness: "codex" as const, color: "#d4a58a", coordinator: false },
];

test("the Agents section lists every graph agent with its color dot, before any message", () => {
  const offlineCore = { call: async () => [], on: () => () => {} } as Core;
  const html = renderToStaticMarkup(
    <PlanLoginProvider core={offlineCore}>
      <AgentsPane
        members={graphRoster}
        focusedAgent="Lead"
        trace={[]}
        onSelectAgent={() => {}}
        onEditAgents={() => {}}
      />
    </PlanLoginProvider>,
  );
  assert.match(html, /class="section-toggle" aria-expanded="true">.*Agents<\/button>/);
  // The edit button sits in the Agents heading, not in the search row.
  const head = html.slice(html.indexOf("sidebar-section-head"));
  assert.match(head.slice(0, head.indexOf("<ul")), /aria-label="Edit agents"/);
  for (const member of graphRoster) {
    const row = html.slice(html.indexOf(`--agent-color:${themeColor(member.color)}`));
    assert.match(row.slice(0, row.indexOf("</li>")), new RegExp(`aria-label="Select agent ${member.name}"`));
  }
  assert.equal(html.match(/class="status-dot"/g)?.length, 4);
});

test("an empty roster still shows the Agents heading with an empty state", () => {
  const offlineCore = { call: async () => [], on: () => () => {} } as Core;
  const html = renderToStaticMarkup(
    <PlanLoginProvider core={offlineCore}>
      <AgentsPane members={[]} focusedAgent="" trace={[]} onSelectAgent={() => {}} />
    </PlanLoginProvider>,
  );
  assert.match(html, />Agents<\/button>/);
  assert.match(html, /No agents yet/);
});

test("a long file list cannot squeeze the agents out of the left column", () => {
  // Layout, not data: the graph and the sidebar read the same roster, but a shrinking upper pane hid it.
  const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "shell.css"), "utf8");
  assert.match(css, /\n\.sidebar \.pane \{\s*flex: 0 0 auto;/);
});

test("the Knowledge section lists the graphs that can be added, or says none exist yet", () => {
  const graph = { name: "reading", items: 3 } as never;
  const html = renderToStaticMarkup(
    <KnowledgePane graphs={[graph]} onOpenGraph={() => {}} onGiveGraph={() => {}} />,
  );
  assert.match(html, />reading</);
  assert.match(html, /3 rows/);
  assert.match(html, /aria-label="reading actions"/);
  assert.match(
    renderToStaticMarkup(<KnowledgePane graphs={[]} onOpenGraph={() => {}} onGiveGraph={() => {}} />),
    /No graph yet/,
  );
});
