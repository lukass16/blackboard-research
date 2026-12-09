import assert from "node:assert/strict";
import { test } from "node:test";
import type { TrackedTask } from "@lilac/core/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import type { Core } from "../core";
import { AppContext, type AppData } from "./app-context";
import { BriefView } from "./BriefView";

const parts = (goal: string, scope = "Noise.") =>
  [
    `## Goal\n${goal}`,
    "## Done looks like\nA fit for five values.",
    `## Out of scope\n${scope}`,
    "## Known so far\nNothing yet.",
    "## Watch for\nAliasing.",
  ].join("\n\n");

const base: TrackedTask = {
  code: "gamma-fit",
  kind: "question",
  text: "How does gamma change the decay?",
  agents: ["Theory"],
  createdAt: 0,
  reports: [],
};

const core = { call: async () => null } as unknown as Core;

/** The brief window of `gamma-fit` for a task with this patch, with or without a core. */
const render = (patch: Partial<TrackedTask>, connected = true) =>
  renderToStaticMarkup(
    <AppContext
      value={
        {
          core: connected ? core : undefined,
          tasks: [{ ...base, ...patch }],
          runs: [],
          experimental: false,
          roster: [],
          talkTo: () => {},
          openReference: () => {},
        } as unknown as AppData
      }
    >
      <BriefView code="gamma-fit" />
    </AppContext>,
  );

test("a task without a brief says so and offers to write one", () => {
  const html = render({});
  assert.match(html, /Brief · Gamma-Fit/);
  assert.match(html, /No brief for Gamma-Fit yet\./);
  assert.match(html, />Write one</);
  assert.equal(render({}, false).includes("Write one"), false);
});

test("an accepted brief reads as five headed parts, with its change log newest first and an Edit button", () => {
  const html = render({
    brief: { at: Date.UTC(2026, 10, 25), by: "Theory", text: parts("Find how gamma shapes the decay.") },
    briefChanges: [
      { at: Date.UTC(2026, 10, 24), why: "First brief" },
      { at: Date.UTC(2026, 10, 25), by: "Theory", why: "Added the aliasing check" },
    ],
  });
  const headings = [...html.matchAll(/<h2>([^<]+)<\/h2>/g)].map((match) => match[1]);
  assert.deepEqual(headings, ["Goal", "Done looks like", "Out of scope", "Known so far", "Watch for"]);
  assert.match(html, /Find how gamma shapes the decay\./);
  assert.ok(html.indexOf("Added the aliasing check") < html.indexOf("First brief"));
  assert.match(html, />Edit</);
  assert.equal(html.includes("brief-waiting"), false);
});

test("a waiting change marks only the parts it changes, with why and Accept, Edit, Dismiss", () => {
  const html = render({
    brief: { at: 1, text: parts("Find how gamma shapes the decay.") },
    briefProposal: {
      at: 2,
      by: "Theory",
      why: "Noise matters now",
      text: parts("Find how gamma shapes the decay.", "Nothing."),
    },
  });
  assert.equal(html.match(/class="brief-part changed"/g)?.length, 1);
  assert.match(html, /Out of scope<span class="brief-changed">changed<\/span>/);
  assert.match(html, /Waiting for you:/);
  assert.match(html, /Noise matters now/);
  for (const action of ["Accept", "Edit", "Dismiss"]) assert.match(html, new RegExp(`>${action}<`));
});

test("a first brief that waits is offered whole, with nothing marked as changed", () => {
  const html = render({
    briefProposal: { at: 1, by: "Theory", why: "First brief", text: parts("Fit gamma.") },
  });
  assert.match(html, /Suggested as the brief:/);
  assert.equal(html.includes("brief-changed"), false);
  assert.match(html, /Fit gamma\./);
});

test("without a core the brief can be read but not decided", () => {
  const html = render(
    { briefProposal: { at: 1, by: "Theory", why: "First brief", text: parts("Fit gamma.") } },
    false,
  );
  assert.match(html, /Suggested as the brief:/);
  assert.equal(/>(Accept|Edit|Dismiss)</.test(html), false);
});
