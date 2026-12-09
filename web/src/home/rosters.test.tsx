import assert from "node:assert/strict";
import { test } from "node:test";
import type { RosterSummary } from "@lilac/core/remote-wire";
import { renderToStaticMarkup } from "react-dom/server";
import { RosterDetail, RosterGallery } from "./Rosters";

const agents = [
  { name: "Lead", color: "#e6e6e6", coordinator: true },
  { name: "Theory", color: "#8eb4d4", coordinator: false },
];
const roster = (name: string, version = 1): RosterSummary => ({
  name,
  version,
  updatedAt: "2026-11-27T09:15:00.000Z",
  agents,
});
const noop = () => {};
const gallery = (rosters: RosterSummary[]) =>
  renderToStaticMarkup(<RosterGallery rosters={rosters} onOpen={noop} onDuplicate={noop} onDelete={noop} />);

test("no rosters says how to save one", () => {
  const html = gallery([]);
  assert.match(html, /No saved rosters yet/);
  assert.doesNotMatch(html, /class="card"/);
});

test("each roster is a card with its version, its agents as colors, and Duplicate and Delete", () => {
  const html = gallery([roster("reading"), roster("theory-team", 3), roster("lab-default")]);
  assert.equal(html.match(/class="card"/g)?.length, 3);
  assert.match(html, /theory-team<span class="card-meta">v3</);
  assert.match(html, /2 agents/);
  assert.equal(html.match(/>Duplicate</g)?.length, 3);
  assert.equal(html.match(/>Delete</g)?.length, 3);
  // Two colors per card, and nothing else carries color.
  assert.equal(html.match(/<i /g)?.length, 6);
  assert.doesNotMatch(html, /Delete\?/);
});

test("twelve rosters are twelve cards", () => {
  const html = gallery(Array.from({ length: 12 }, (_, n) => roster(`team-${n}`)));
  assert.equal(html.match(/class="card"/g)?.length, 12);
});

test("an opened roster lists its versions newest first, marks the current one, and restores the others", () => {
  const html = renderToStaticMarkup(
    <RosterDetail
      roster={roster("theory-team", 3)}
      versions={[
        { version: 3, createdAt: "2026-11-29T12:00:00.000Z", note: "Added Reviewer" },
        { version: 2, createdAt: "2026-11-28T12:00:00.000Z", note: "" },
      ]}
      onRestore={noop}
    />,
  );
  assert.ok(html.indexOf(">v3<") < html.lastIndexOf(">v2<"));
  assert.equal(html.match(/>Current</g)?.length, 1);
  assert.equal(html.match(/>Restore</g)?.length, 1);
  assert.match(html, /coordinator/);
});
