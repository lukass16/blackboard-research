import assert from "node:assert/strict";
import { test } from "node:test";
import type { RosterMember, RosterState } from "@lilac/core/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import type { Core } from "../core";
import { PlanLoginProvider } from "../plan-login";
import { AppContext, type AppData } from "../workspace/app-context";
import { RosterBar } from "./RosterBar";
import { RosterView } from "./RosterWindow";

const members: RosterMember[] = [
  { name: "Lead", role: "Coordinator", harness: "claude-code", color: "#e6e6e6", coordinator: true },
  { name: "Theory", role: "Theory", harness: "codex", color: "#8eb4d4", coordinator: false },
];
const agents = members.map(({ name, color, coordinator }) => ({ name, color, coordinator }));
const from = { name: "theory-team", version: 3 };
const history = [
  { at: new Date(2026, 10, 27, 9, 15).getTime(), note: "Picked theory-team v3", agents },
  { at: new Date(2026, 10, 27, 14, 2).getTime(), note: "Changed Theory", agents },
];

const view = (state: Partial<RosterState>, props: Partial<Parameters<typeof RosterView>[0]> = {}) =>
  renderToStaticMarkup(
    <RosterView
      state={{ edited: false, history, ...state }}
      members={members}
      rosters={[]}
      panel={undefined}
      busy={false}
      onPanel={() => {}}
      onSave={() => {}}
      onPull={() => {}}
      onRestore={() => {}}
      {...props}
    />,
  );

test("in sync shows the roster and no flag; Reset appears only once edited", () => {
  const synced = view({ from, latest: 3 });
  assert.match(synced, /theory-team v3/);
  assert.match(synced, />Save as v4</);
  assert.doesNotMatch(synced, /Edited|available|Reset/);

  const edited = view({ from, edited: true, latest: 3 });
  assert.match(edited, /roster-chip edited">Edited</);
  assert.match(edited, />Reset</);
});

test("an update shows its version and a Pull button", () => {
  const html = view({ from, latest: 5 });
  assert.match(html, /roster-chip update">v5 available</);
  assert.match(html, />Pull v5</);
});

test("a team with no roster is Not saved: it can be saved as new, not as a next version", () => {
  const html = view({});
  assert.match(html, /Not saved/);
  assert.doesNotMatch(html, /Save as v/);
  assert.match(html, />Save as new…</);
});

test("signed out, Save and Change are off and the history still restores", () => {
  const html = view({ from }, { rosters: null });
  assert.match(html, /Sign in to save rosters/);
  assert.match(html, /<button type="button" disabled="">Save as v4</);
  assert.match(html, /<button type="button" disabled="" aria-pressed="false">Change…</);
  assert.match(html, /<button type="button">Restore</);
});

test("history lists newest first, marks the current team, and restores the others", () => {
  const html = view({ from });
  assert.ok(html.indexOf("Changed Theory") < html.indexOf("Picked theory-team v3"));
  assert.equal(html.match(/>Current</g)?.length, 1);
  assert.equal(html.match(/>Restore</g)?.length, 1);
});

test("a stale save names the account's version and offers the next one on top of it", () => {
  const html = view({ from }, { stale: 5 });
  assert.match(html, /theory-team is at v5 on your account/);
  assert.match(html, />Save as v6</);
});

test("Change lists the account's rosters as colored dots", () => {
  const html = view(
    { from },
    {
      panel: "change",
      rosters: [
        {
          name: "reading",
          version: 1,
          updatedAt: "",
          agents: [{ name: "Lead", color: "#e6e6e6", coordinator: true }],
        },
        { name: "theory-team", version: 3, updatedAt: "", agents },
      ],
    },
  );
  assert.match(html, /roster-pick-name">reading</);
  assert.match(html, /roster-version">v3</);
  assert.match(html, /The current team stays in History/);
});

test("the Agents window's edit bar carries the roster caption, Refresh and New agent", () => {
  const core = { call: async () => [], on: () => () => {} } as Core;
  const bar = (rosterState: RosterState) =>
    renderToStaticMarkup(
      <PlanLoginProvider core={core}>
        <AppContext
          value={
            { roster: members, rosterState, newAgent: () => {}, openWindow: () => {} } as unknown as AppData
          }
        >
          <RosterBar />
        </AppContext>
      </PlanLoginProvider>,
    );
  assert.match(
    bar({ edited: true, history, from }),
    /roster-caption[^>]*>.*theory-team v3.*roster-flag edited/,
  );
  const html = bar({ edited: false, history });
  assert.match(html, /Not saved/);
  assert.match(html, /aria-label="New agent"/);
  assert.match(html, /Refresh/);
});
