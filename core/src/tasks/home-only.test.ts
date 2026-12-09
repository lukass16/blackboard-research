import assert from "node:assert/strict";
import { test } from "node:test";
import type { Handlers } from "../server.js";
import { keepTasksAtHome } from "./home-only.js";

test("away from home, task writes are refused and reads still work", async () => {
  let home = false;
  const calls: string[] = [];
  const handlers = {
    "tasks/list": () => {
      calls.push("list");
      return { tasks: [] };
    },
    "tasks/report": () => {
      calls.push("report");
      return {};
    },
    "tasks/propose": () => {
      calls.push("propose");
      return {};
    },
  } as unknown as Handlers;
  // The wrapper covers every write; the rest of the table is only what the test needs.
  const guarded = keepTasksAtHome(
    new Proxy(handlers, { get: (target, key) => (target as never)[key] ?? (() => ({})) }),
    () => home,
  );
  assert.deepEqual(await guarded["tasks/list"](undefined), { tasks: [] });
  await assert.rejects(async () => guarded["tasks/report"]({ code: "t1", text: "x" }), /home machine/);
  await assert.rejects(async () => guarded["tasks/propose"]({ type: "new" } as never), /home machine/);
  assert.deepEqual(calls, ["list"]);

  home = true;
  await guarded["tasks/report"]({ code: "t1", text: "x" });
  assert.deepEqual(calls, ["list", "report"]);
});
