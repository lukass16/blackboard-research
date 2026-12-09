import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { checkSte, formatSteReport, parseSteArgs, STE_BANNED, STE_MAX_WORDS } from "./check.js";

const short = "Open the file. Read the note. Write the result. Check the score. Keep the noun.";

test("short active sentences score 100", () => {
  const report = checkSte(short);
  assert.equal(report.score, 100);
  assert.equal(report.pass, true);
  assert.equal(report.long, 0);
  assert.equal(report.passive, 0);
  assert.deepEqual(report.banned, []);
});

test("a sentence past the word cap, a passive, and a banned word each cost score", () => {
  const words = Array.from({ length: STE_MAX_WORDS + 1 }, (_, i) => `w${i}`).join(" ");
  const long = checkSte(`${words}.`);
  assert.equal(long.long, 1);
  assert.equal(long.score, 0);

  const passive = checkSte("The file is opened.");
  assert.equal(passive.passive, 1);
  assert.equal(checkSte("Set the value.").passive, 0);

  const banned = checkSte(`${short} Do not put a ledger here.`);
  assert.equal(banned.banned[0]?.word, "ledger");
  // Five clean sentences plus one with a banned word: one issue in six.
  assert.equal(banned.sentences, 6);
  assert.equal(banned.score, 83);

  // One issue in five sentences is the default gate.
  const gate = checkSte("Open the file. Read the note. Write the result. Check the score. Avoid the ledger.");
  assert.equal(gate.score, 80);
  assert.equal(gate.pass, true);
  assert.equal(checkSte("Open it. Avoid the ledger.", 90).pass, false);
});

test("code spans and a longer word do not count as a banned use", () => {
  const report = checkSte("Keep the noun. The list names `ledger` and `anchor`.");
  assert.deepEqual(report.banned, []);
  assert.equal(checkSte("Send an acknowledgement.").banned.length, 0);
  assert.equal(checkSte("The acks arrived.").banned[0]?.word, "ack");
});

test("empty text passes, and the report names the hits", () => {
  assert.equal(checkSte("").score, 100);
  assert.equal(checkSte("   \n").pass, true);
  const line = formatSteReport("note.md", checkSte("Use the ledger."));
  assert.match(line, /^note\.md {2}0\/100 {2}fail\n/);
  assert.match(line, /banned: 1 \(ledger\)/);
});

test("the threshold flag is an integer from 0 to 100", () => {
  assert.deepEqual(parseSteArgs(["--threshold", "90", "a.md"]), { threshold: 90, files: ["a.md"] });
  assert.deepEqual(parseSteArgs([]), { threshold: 80, files: [] });
  assert.throws(() => parseSteArgs(["--threshold", "80.5"]), /usage: lilac ste-check/);
  assert.throws(() => parseSteArgs(["--nope"]), /usage: lilac ste-check/);
});

test("the skill file itself clears the default gate and names every banned word", async () => {
  const text = await readFile(new URL("../../skills/asd-ste100/SKILL.md", import.meta.url), "utf8");
  const report = checkSte(text);
  assert.equal(report.long, 0);
  assert.equal(report.passive, 0);
  assert.equal(report.score, 100);
  for (const word of STE_BANNED) assert.match(text, new RegExp(`\`${word}\``));
  assert.match(text, /do not change when you write/i);
  assert.match(text, /20 words/);
});
