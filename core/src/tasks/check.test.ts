import assert from "node:assert/strict";
import { test } from "node:test";
import type { EvidenceLine } from "../protocol.js";
import { checkEvidence, type EvidenceLookups, formatEvidence } from "./check.js";
import { callTaskTool } from "./mcp.js";

// Two papers the project has, and one link that opens.
const PAPERS: Record<string, string> = {
  smith2020cross:
    "We find that the pulse width shrinks by 57.9% when the gain\nis raised, and the thresh-\nold is 1,200 mW.",
  lovelace2021temporal: "Pulses trap one another through XPM. The identity holds for two modes.",
};
const lookups: EvidenceLookups = {
  sourceText: (id) => PAPERS[id],
  linkOpens: async (url) => url === "https://example.org/data",
};

const report = (found: string[]) =>
  [
    "## Answer",
    "Gain shrinks the pulse.",
    "## What we found",
    ...found,
    "## How we tested it",
    "One sweep.",
    "## Sources",
    "- source:smith2020cross",
  ].join("\n");

const states = (lines: EvidenceLine[]) => lines.map((line) => `${line.kind}:${line.state}`);

test("a quote found in its paper passes, after folding case, spaces, curly quotes and line-break hyphens", async () => {
  const lines = await checkEvidence(
    report([
      "- The width shrinks (source:smith2020cross): \u201cThe PULSE width shrinks by 57.9% when the gain is raised\u201d.",
      '- A threshold exists (source:smith2020cross): "the threshold is 1,200 mW" at 1200 mW.',
    ]),
    lookups,
  );
  assert.deepEqual(states(lines), ["source:ok", "quote:ok", "quote:ok", "number:ok"]);
  assert.equal(lines.filter((line) => line.state !== "ok").length, 0);
});

test("a quote that was changed fails, and one that skips words with an ellipsis is checked piece by piece", async () => {
  const lines = await checkEvidence(
    report([
      '- Changed (source:smith2020cross): "the pulse width grows by 57.9% when the gain is raised".',
      '- Skipped (source:smith2020cross): "the pulse width shrinks \u2026 and the threshold is 1,200 mW".',
    ]),
    lookups,
  );
  const quotes = lines.filter((line) => line.kind === "quote");
  assert.deepEqual(
    quotes.map((line) => line.state),
    ["fail", "ok"],
  );
  assert.equal(quotes[0]?.detail, "not found in smith2020cross");
});

test("a quote is checked against the papers named on its own line only", async () => {
  const lines = await checkEvidence(
    report([
      '- A claim (source:lovelace2021temporal): "the pulse width shrinks by 57.9% when the gain is raised".',
    ]),
    lookups,
  );
  assert.equal(lines.find((line) => line.kind === "quote")?.state, "fail");
});

test("a source key no paper has fails, and a quote with no source on its line only warns", async () => {
  const lines = await checkEvidence(
    report([
      "- Made up (source:ghost2030paper).",
      '- Loose: "pulses trap one another through XPM" with no source.',
    ]),
    lookups,
  );
  assert.deepEqual(
    lines.find((line) => line.subject === "ghost2030paper"),
    {
      kind: "source",
      state: "fail",
      subject: "ghost2030paper",
      detail: "no paper with this key",
    },
  );
  assert.deepEqual(
    lines.find((line) => line.kind === "quote"),
    {
      kind: "quote",
      state: "warn",
      subject: "pulses trap one another through XPM",
      detail: "names no source",
    },
  );
});

test("a number in a claim that is not in its quote warns, and a dead link warns", async () => {
  const lines = await checkEvidence(
    report([
      '- Width falls 60% (source:smith2020cross): "the pulse width shrinks by 57.9% when the gain is raised". Data: https://example.org/data and https://example.org/gone.',
    ]),
    lookups,
  );
  assert.deepEqual(
    lines.filter((line) => line.state !== "ok").map((line) => [line.kind, line.subject, line.detail]),
    [
      ["number", "60", "not in its quote"],
      ["link", "https://example.org/gone", "did not open"],
    ],
  );
  assert.equal(
    lines.some((line) => line.kind === "link" && line.state === "ok"),
    true,
  );
});

test("the marks and the list number are not claim numbers, and fenced code claims nothing", async () => {
  const lines = await checkEvidence(
    [
      '1. Pulse (source:smith2020cross): "the pulse width shrinks by 57.9% when the gain is raised".',
      "```",
      '- Example (source:ghost2030paper): "this is only a syntax example in code"',
      "```",
    ].join("\n"),
    lookups,
  );
  assert.deepEqual(states(lines), ["source:ok", "quote:ok"]);
});

test("the result reads as a count and one line per item", async () => {
  const lines = await checkEvidence(report(["- Made up (source:ghost2030paper)."]), lookups);
  assert.equal(
    formatEvidence(lines),
    [
      "2 checked: 1 hard failure, 0 warnings.",
      "fail source ghost2030paper: no paper with this key",
      "ok source smith2020cross",
    ].join("\n"),
  );
});

test("check_report asks the core for the caller's check and returns it as text", async () => {
  const calls: unknown[] = [];
  const text = await callTaskTool(
    "check_report",
    { code: "$Gamma-Fit" },
    async (method, params) => {
      calls.push([method, params]);
      return [{ kind: "source", state: "ok", subject: "smith2020cross" }];
    },
    "Reviewer",
  );
  assert.deepEqual(calls, [["tasks/checkReport", { code: "gamma-fit", agent: "Reviewer" }]]);
  assert.equal(text, "1 checked: 0 hard failures, 0 warnings.\nok source smith2020cross");
});
