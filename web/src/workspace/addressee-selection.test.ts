import assert from "node:assert/strict";
import { test } from "node:test";
import {
  type AddresseeSelection,
  addresseeGesture,
  defaultAddressees,
  selectAddressee,
} from "./addressee-selection";

const members = [
  { name: "Lead", coordinator: true },
  { name: "Theory", coordinator: false },
  { name: "Numerics", coordinator: false },
  { name: "Reviewer", coordinator: false },
];
const order = members.map((member) => member.name);

function pick(current: AddresseeSelection, gesture: Parameters<typeof selectAddressee>[1]) {
  return selectAddressee(current, gesture, order, "Lead");
}

test("the default addressee is the lead", () => {
  assert.deepEqual(defaultAddressees(members), { names: ["Lead"], anchor: "Lead", implicit: true });
  assert.deepEqual(defaultAddressees([]), { names: [], anchor: "", implicit: true });
});

test("a plain click replaces the selection", () => {
  const next = pick(defaultAddressees(members), { kind: "replace", name: "Numerics" });
  assert.deepEqual(next, { names: ["Numerics"], anchor: "Numerics", implicit: false });
});

test("ctrl-click toggles a name without dropping the others", () => {
  const replaced = pick(defaultAddressees(members), { kind: "replace", name: "Numerics" });
  const added = pick(replaced, { kind: "toggle", name: "Theory" });
  assert.deepEqual(added.names, ["Numerics", "Theory"]);
  const removed = pick(added, { kind: "toggle", name: "Numerics" });
  assert.deepEqual(removed.names, ["Theory"]);
  assert.equal(removed.anchor, "Numerics");
});

test("shift-click selects the roster range from the anchor", () => {
  const anchor = pick(defaultAddressees(members), { kind: "replace", name: "Theory" });
  const range = pick(anchor, { kind: "range", name: "Reviewer" });
  assert.deepEqual(range, {
    names: ["Theory", "Numerics", "Reviewer"],
    anchor: "Theory",
    implicit: false,
  });
  const back = pick(range, { kind: "range", name: "Lead" });
  assert.deepEqual(back.names, ["Lead", "Theory"]);
  assert.equal(back.anchor, "Theory");
});

test("a line-start mention replaces the default lead, and removing a chip drops that name", () => {
  const start = defaultAddressees(members);
  const mentioned = pick(start, { kind: "mentions", names: ["numerics", "Numerics", "Nobody"] });
  // The untouched lead chip is a fallback. Naming Numerics is not also a message to Lead.
  assert.deepEqual(mentioned.names, ["Numerics"]);
  assert.equal(mentioned.implicit, false);
  assert.equal(pick(mentioned, { kind: "mentions", names: ["Numerics"] }), mentioned);
  const dropped = pick(mentioned, { kind: "remove", name: "Lead" });
  assert.deepEqual(dropped.names, ["Numerics"]);
  const cleared = pick(dropped, { kind: "remove", name: "Numerics" });
  assert.deepEqual(cleared, { names: ["Lead"], anchor: "Lead", implicit: true });
  assert.deepEqual(pick(mentioned, { kind: "remove" }), { names: ["Lead"], anchor: "Lead", implicit: true });
  // A click on the lead is a choice. A later @ replaces that lead.
  const chosen = pick(start, { kind: "replace", name: "Lead" });
  assert.equal(chosen.implicit, false);
  assert.deepEqual(pick(chosen, { kind: "mentions", names: ["Theory"] }).names, ["Theory"]);
  const several = pick(chosen, { kind: "mentions", names: ["Numerics", "Reviewer"] });
  assert.deepEqual(several.names, ["Numerics", "Reviewer"]);
});

test("shift and ctrl map onto range and toggle", () => {
  assert.deepEqual(addresseeGesture({ shiftKey: false, metaKey: false, ctrlKey: false }, "Theory"), {
    kind: "replace",
    name: "Theory",
  });
  assert.deepEqual(addresseeGesture({ shiftKey: true, metaKey: true, ctrlKey: false }, "Theory"), {
    kind: "range",
    name: "Theory",
  });
  assert.deepEqual(addresseeGesture({ shiftKey: false, metaKey: true, ctrlKey: false }, "Theory"), {
    kind: "toggle",
    name: "Theory",
  });
  assert.deepEqual(addresseeGesture({ shiftKey: false, metaKey: false, ctrlKey: true }, "Theory"), {
    kind: "toggle",
    name: "Theory",
  });
});
