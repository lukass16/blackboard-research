import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { TaskLimit } from "../protocol.js";
import { Cost, DEFAULT_LIMIT } from "./cost.js";

// A fake clock and a fake key: `spend.total` is what OpenRouter says the key has used, or nothing on a plan login.
function setup(root: string, limits: Record<string, TaskLimit> = {}) {
  const clock = { now: 0 };
  const spend: { total: number | undefined } = { total: undefined };
  const open = () =>
    Cost.open(root, {
      limitOf: (code) => limits[code],
      measure: async () => spend.total,
      now: () => clock.now,
    });
  return { clock, spend, open };
}
const temp = () => mkdtemp(path.join(tmpdir(), "lilac-cost-"));
const turn = { tokens: 1_000, ms: 5_000 };

test("a turn adds its tokens, time and money to its Task and to the project", async () => {
  const { spend, open } = setup(await temp());
  const cost = await open();
  spend.total = 10;
  await cost.begin();
  spend.total = 10.25;
  await cost.finish("damping", turn);
  spend.total = 10.5;
  await cost.finish("gamma", { tokens: 500, ms: 1_000 });
  const { project, tasks } = cost.state([
    { code: "damping" } as never,
    { code: "gamma" } as never,
    { code: "idle" } as never,
  ]);
  assert.deepEqual(tasks.damping, {
    tokens: 1_000,
    ms: 5_000,
    turns: 1,
    usd: 0.25,
    since: 0,
    grants: 0,
    limit: DEFAULT_LIMIT,
  });
  assert.equal(tasks.gamma?.usd, 0.25);
  assert.equal(tasks.idle, undefined);
  assert.deepEqual(project, { tokens: 1_500, ms: 6_000, turns: 2, usd: 0.5 });
});

test("a plan login adds tokens, time and turns, and no money", async () => {
  const { open } = setup(await temp());
  const cost = await open();
  await cost.begin();
  await cost.finish("damping", turn);
  const { project, tasks } = cost.state([{ code: "damping" } as never]);
  assert.equal(project.usd, undefined);
  assert.equal(tasks.damping?.usd, undefined);
  assert.equal(project.tokens, 1_000);
});

test("a Task stops at each limit, and a Continue allows the same amount again", async () => {
  const { clock, spend, open } = setup(await temp(), { tight: { tokens: 1_500, usd: 1, days: 2 } });
  const cost = await open();
  spend.total = 0;
  await cost.begin();
  assert.equal(cost.reached("tight"), undefined);
  await cost.finish("tight", turn);
  assert.equal(cost.reached("tight"), undefined);
  await cost.finish("tight", turn);
  assert.match(cost.reached("tight") ?? "", /^Tight used 2k of 1\.5k tokens/);
  await cost.grant("tight");
  assert.equal(cost.reached("tight"), undefined);
  assert.equal(cost.limit("tight").tokens, 3_000);

  spend.total = 2.5;
  await cost.finish("tight", { tokens: 1, ms: 1 });
  assert.match(cost.reached("tight") ?? "", /Tight spent \$2\.50 of \$2\.00/);
  await cost.grant("tight");
  assert.equal(cost.reached("tight"), undefined);

  clock.now = 3 * 86_400_000;
  assert.equal(cost.reached("tight"), undefined);
  clock.now = 7 * 86_400_000;
  assert.match(cost.reached("tight") ?? "", /Tight ran for 7 of 6 days/);
  // A Task that has not run has nothing to stop, and the defaults are generous.
  assert.equal(cost.reached("fresh"), undefined);
  assert.deepEqual(DEFAULT_LIMIT, { tokens: 50_000_000, usd: 100, days: 30 });
});

test("a restart keeps the totals and the grants, and a rename moves a Task's totals", async () => {
  const root = await temp();
  const first = setup(root);
  const cost = await first.open();
  await cost.finish("damping", turn);
  await cost.grant("damping");
  await cost.rename("damping", "decay");
  const again = await setup(root).open();
  const { project, tasks } = again.state([{ code: "decay" } as never, { code: "damping" } as never]);
  assert.equal(project.tokens, 1_000);
  assert.equal(tasks.decay?.grants, 1);
  assert.equal(tasks.damping, undefined);
});
