import assert from "node:assert/strict";
import { test } from "node:test";
import { hardwareText } from "./Environments";

test("hardware reads as CPUs, memory, and GPUs when there are any", () => {
  const facts = {
    hostname: "grace",
    os: "linux",
    arch: "x64",
    cpus: 32,
    memoryBytes: 256 * 2 ** 30,
    gpus: [{ name: "A100" }, { name: "A100" }],
    scheduler: "slurm" as const,
    lilacVersion: "1",
    sandbox: "unavailable" as const,
  };
  assert.equal(hardwareText(facts), "32 CPUs · 256 GB · 2 GPUs");
  assert.equal(hardwareText({ ...facts, gpus: [] }), "32 CPUs · 256 GB");
  assert.equal(hardwareText(null), "");
});
