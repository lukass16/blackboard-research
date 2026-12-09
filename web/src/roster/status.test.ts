import assert from "node:assert/strict";
import { test } from "node:test";
import type { RosterState } from "@lilac/core/protocol";
import { rosterFlags, rosterStatus, whenLabel } from "./status";

const state = (patch: Partial<RosterState>): RosterState => ({ edited: false, history: [], ...patch });

test("a team with no saved roster says Not saved, and the four states read as the plan's table", () => {
  assert.deepEqual(rosterStatus(undefined), { title: "Not saved", edited: false });
  assert.equal(rosterStatus(state({ edited: true })).title, "Not saved");

  const from = { name: "theory-team", version: 3 };
  assert.deepEqual(rosterFlags(rosterStatus(state({ from, latest: 3 }))), []);
  assert.deepEqual(rosterFlags(rosterStatus(state({ from, edited: true, latest: 3 }))), ["Edited"]);
  assert.deepEqual(rosterFlags(rosterStatus(state({ from, latest: 5 }))), ["v5 available"]);
  assert.deepEqual(rosterFlags(rosterStatus(state({ from, edited: true, latest: 5 }))), [
    "Edited",
    "v5 available",
  ]);
  // Not signed in: the newest version is unknown, so no update is claimed.
  assert.deepEqual(rosterFlags(rosterStatus(state({ from }))), []);
  assert.equal(rosterStatus(state({ from })).title, "theory-team v3");
});

test("a history time reads Today, a weekday within the week, or a date", () => {
  const now = new Date(2026, 10, 29, 15, 0).getTime(); // Sunday
  assert.equal(whenLabel(new Date(2026, 10, 29, 14, 2).getTime(), now), "Today 14:02");
  assert.equal(whenLabel(new Date(2026, 10, 23, 9, 15).getTime(), now), "Mon 09:15");
  assert.equal(whenLabel(new Date(2026, 9, 12, 9, 15).getTime(), now), "12 Oct");
});
