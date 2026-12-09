import assert from "node:assert/strict";
import { test } from "node:test";
import { foldThreads } from "@lilac/core/channel-threads";
import type { ChannelMessage, RosterMember } from "@lilac/core/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import type { Core } from "../core";
import { PlanLoginProvider } from "../plan-login";
import { AgentsPane, ThreadsPane } from "./Sidebar";

const offlineCore = { call: async () => [], on: () => () => {} } as Core;

const roster: RosterMember[] = [
  { name: "Lead", role: "lead", harness: "claude-code", color: "#a89bcc", coordinator: true },
  { name: "Theory", role: "theory", harness: "codex", color: "#7f9fcf", coordinator: false },
];

test("agent rows use a single grid line with fixed control columns", () => {
  const html = renderToStaticMarkup(
    <PlanLoginProvider core={offlineCore}>
      <AgentsPane
        members={roster}
        focusedAgent="Lead"
        trace={[]}
        onSelectAgent={() => {}}
        onEditAgent={() => {}}
      />
    </PlanLoginProvider>,
  );
  assert.match(html, /class="agent-line active"/);
  assert.match(html, /agent-row-hit/);
  assert.equal(html.includes("agent-detail"), false);
  assert.match(html, /aria-label="Configure agent Lead"/);
  assert.equal(html.includes("agent-row is-lead"), false);
  assert.match(html, /Theory/);
});

test("the Threads pane lists open threads, folds the done ones, and says so when empty", () => {
  const base = { to: "user", time: 1 } as const;
  const messages: ChannelMessage[] = [
    {
      ...base,
      id: "o",
      from: "Lead",
      kind: "thread",
      threadStatus: "open",
      thread: "damping",
      text: "Damping study",
      audience: ["Lead", "Theory"],
    },
    {
      ...base,
      id: "o2",
      from: "Lead",
      kind: "thread",
      threadStatus: "open",
      thread: "old",
      text: "Old review",
      audience: ["Lead", "Theory"],
    },
    { ...base, id: "c2", from: "Lead", kind: "thread", threadStatus: "closed", thread: "old", text: "ok" },
  ];
  const render = (query = "", list = messages) =>
    renderToStaticMarkup(
      <ThreadsPane
        query={query}
        threads={foldThreads(list)}
        messages={list}
        members={roster}
        running={{ damping: ["Theory"] }}
        onOpen={() => {}}
        onStop={() => {}}
      />,
    );
  const html = render();
  assert.match(html, /Open thread Damping study/);
  assert.match(html, /data-status="active"/);
  // Done folds under one row and lists nothing until opened.
  assert.match(html, /Done · 1/);
  assert.equal(html.includes("Open thread Old review"), false);
  // Searching opens the fold so a match is never hidden.
  assert.match(render("old"), /Open thread Old review/);
  assert.match(render("zzz"), /No matching threads/);
  assert.match(render("", []), /No threads yet/);
});
