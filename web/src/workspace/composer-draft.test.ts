import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { defaultAddressees, selectAddressee } from "./addressee-selection";
import {
  type AddresseeTag,
  addressedDraft,
  COMPOSER_COMPACT_HEIGHT,
  COMPOSER_COMPACT_WIDTH,
  composerCompact,
  composerPlaceholder,
  type DraftMember,
  draftAddressees,
  removeLineMention,
} from "./composer-draft";

const roster: DraftMember[] = [
  { name: "Lead", coordinator: true, color: "#a89bcc" },
  { name: "Numerics", coordinator: false, color: "#8fb08f" },
  { name: "Theory", coordinator: false, color: "#7f9fcf" },
  { name: "Reviewer", coordinator: false, color: "#d1b27a" },
];

function names(tags: AddresseeTag[]): string[] {
  return tags.map((tag) => (tag.kind === "member" ? tag.name : `multi:${tag.count}`));
}

test("no mention shows the lead, and the chip is not removable", () => {
  assert.deepEqual(draftAddressees("where are we", roster), [
    { kind: "member", name: "Lead", lead: true, color: "#a89bcc", removable: false },
  ]);
  assert.deepEqual(draftAddressees("@Nobody hi", roster), [
    { kind: "member", name: "Lead", lead: true, color: "#a89bcc", removable: false },
  ]);
  assert.deepEqual(draftAddressees("see @Numerics", roster), [
    { kind: "member", name: "Lead", lead: true, color: "#a89bcc", removable: false },
  ]);
  assert.deepEqual(draftAddressees("hi", []), []);
});

test("one line-start mention is that agent's chip", () => {
  assert.deepEqual(draftAddressees("@Numerics check the plot", roster), [
    { kind: "member", name: "Numerics", lead: false, color: "#8fb08f", removable: true },
  ]);
  assert.deepEqual(names(draftAddressees("hello\n@Theory the bound", roster)), ["Theory"]);
});

test("three mentions stay in order, and a repeated name is one chip", () => {
  const text = "@Numerics one\n@Theory two\n@numerics again\n@Reviewer three";
  assert.deepEqual(draftAddressees(text, roster), [
    { kind: "member", name: "Numerics", lead: false, color: "#8fb08f", removable: true },
    { kind: "member", name: "Theory", lead: false, color: "#7f9fcf", removable: true },
    { kind: "member", name: "Reviewer", lead: false, color: "#d1b27a", removable: true },
  ]);
  assert.deepEqual(names(draftAddressees("@Numerics\n@numerics\n@Numerics again", roster)), ["Numerics"]);
});

test("four mentions collapse to one multi chip that lists every name", () => {
  const text = "@Numerics\n@Theory\n@Reviewer\n@Lead\n@Numerics again";
  assert.deepEqual(draftAddressees(text, roster), [
    {
      kind: "multi",
      count: 4,
      names: ["Numerics", "Theory", "Reviewer", "Lead"],
      removable: true,
    },
  ]);
});

test("removing a chip deletes that @mention and leaves the others", () => {
  const text = "@Numerics check\n@Theory the bound\n@Numerics again";
  const next = removeLineMention(text, "Numerics");
  assert.equal(next, "check\n@Theory the bound\nagain");
  assert.deepEqual(names(draftAddressees(next, roster)), ["Theory"]);
  assert.equal(removeLineMention("@Numerics\n@Theory hi", "numerics"), "@Theory hi");
  assert.equal(removeLineMention("see @Numerics\n@Theory hi", "Numerics"), "see @Numerics\n@Theory hi");
  const cleared = removeLineMention("@Numerics check\n@Theory the bound");
  assert.equal(cleared, "check\nthe bound");
  assert.deepEqual(names(draftAddressees(cleared, roster)), ["Lead"]);
});

test("typing @Theory does not also address the default lead", () => {
  const order = roster.map((member) => member.name);
  const mentioned = selectAddressee(
    defaultAddressees(roster),
    { kind: "mentions", names: ["Theory"] },
    order,
    "Lead",
  );
  assert.equal(
    addressedDraft("what's up? answer quick!", mentioned.names, "Lead"),
    "@Theory\nwhat's up? answer quick!",
  );
});

test("send addresses every selected agent, and a plain lead message stays plain", () => {
  assert.equal(addressedDraft("where are we", ["Lead"], "Lead"), "where are we");
  assert.equal(
    addressedDraft("check the plot", ["Lead", "Numerics"], "Lead"),
    "@Lead\ncheck the plot\n@Numerics\ncheck the plot",
  );
  assert.equal(addressedDraft("@Numerics check the plot", ["Numerics"], "Lead"), "@Numerics check the plot");
});

test("a typed mention replaces every chip, including an explicit lead", () => {
  const order = roster.map((member) => member.name);
  const chosen = selectAddressee(defaultAddressees(roster), { kind: "replace", name: "Lead" }, order, "Lead");
  assert.equal(chosen.implicit, false);
  const mentioned = selectAddressee(chosen, { kind: "mentions", names: ["Numerics"] }, order, "Lead");
  assert.deepEqual(mentioned.names, ["Numerics"]);
  assert.equal(addressedDraft("@Numerics why", ["Lead"], "Lead"), "@Numerics why");
  assert.equal(addressedDraft("@Numerics why", ["Lead", "Numerics"], "Lead"), "@Numerics why");
  assert.equal(addressedDraft("@Numerics why", mentioned.names, "Lead"), "@Numerics why");
  assert.deepEqual(names(draftAddressees("@Numerics, @Reviewer — quick opinion", roster)), [
    "Numerics",
    "Reviewer",
  ]);
});

test("the placeholder keeps the mention hint until the pane is compact", () => {
  assert.equal(composerPlaceholder(false, false), "Message the channel (@ to mention)");
  assert.equal(composerPlaceholder(false, true), "Message the channel");
  assert.equal(composerPlaceholder(true, false), "No agent yet. Add one below to start chatting.");
  assert.equal(composerPlaceholder(true, true), "No agent yet. Add one below to start chatting.");
  assert.equal(
    composerPlaceholder(false, false, "Ctrl+L adds selection"),
    "Message the channel (@ to mention) · Ctrl+L adds selection",
  );
  assert.equal(composerPlaceholder(false, true, "Ctrl+L adds selection"), "Message the channel");
});

test("the composer is compact below the pane width or height", () => {
  assert.equal(composerCompact(COMPOSER_COMPACT_WIDTH, COMPOSER_COMPACT_HEIGHT), false);
  assert.equal(composerCompact(COMPOSER_COMPACT_WIDTH - 1, COMPOSER_COMPACT_HEIGHT), true);
  assert.equal(composerCompact(COMPOSER_COMPACT_WIDTH, COMPOSER_COMPACT_HEIGHT - 1), true);
  assert.equal(composerCompact(800, 600), false);
});

test("the pane container query uses the same compact width and height", () => {
  const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../app.css"), "utf8");
  assert.match(css, new RegExp(`width < ${COMPOSER_COMPACT_WIDTH}px`));
  assert.match(css, new RegExp(`height < ${COMPOSER_COMPACT_HEIGHT}px`));
});
