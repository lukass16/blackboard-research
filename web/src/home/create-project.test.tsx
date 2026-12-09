import assert from "node:assert/strict";
import { test } from "node:test";
import type { RosterSummary } from "@lilac/core/remote-wire";
import { renderToStaticMarkup } from "react-dom/server";
import { RosterChoice } from "./CreateProject";

const rosters: RosterSummary[] = [
  {
    name: "reading",
    version: 1,
    updatedAt: "",
    agents: [{ name: "Lead", color: "#e6e6e6", coordinator: true }],
  },
  {
    name: "theory-team",
    version: 3,
    updatedAt: "",
    agents: [
      { name: "Lead", color: "#e6e6e6", coordinator: true },
      { name: "Theory", color: "#8eb4d4", coordinator: false },
    ],
  },
];

test("the Roster row offers the default team and each saved roster, and is hidden with none", () => {
  assert.equal(renderToStaticMarkup(<RosterChoice rosters={[]} value="" onChange={() => {}} />), "");
  const html = renderToStaticMarkup(<RosterChoice rosters={rosters} value="" onChange={() => {}} />);
  assert.match(html, /<option value="" selected="">Default team<\/option>/);
  assert.match(html, />theory-team v3</);
  assert.doesNotMatch(html, /roster-dots/);
});

test("a picked roster shows one color dot per agent", () => {
  const html = renderToStaticMarkup(
    <RosterChoice rosters={rosters} value="theory-team" onChange={() => {}} />,
  );
  assert.equal(html.match(/<i /g)?.length, 2);
  assert.match(html, /--agent-sky/);
});
