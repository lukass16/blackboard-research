import assert from "node:assert/strict";
import { test } from "node:test";
import { readFacts } from "./facts.js";

test("facts list GPUs and Slurm when their tools answer", async () => {
  const facts = await readFacts({ LILAC_MACHINE_NAME: "grace", LILAC_VERSION: "abc123" }, async (command) => {
    if (command === "nvidia-smi") return "NVIDIA A100-SXM4-80GB, 81920\nNVIDIA A100-SXM4-80GB, 81920\n";
    return "slurm 23.02.7";
  });
  assert.equal(facts.hostname, "grace");
  assert.deepEqual(facts.gpus, [
    { name: "NVIDIA A100-SXM4-80GB", memoryBytes: 81920 * 2 ** 20 },
    { name: "NVIDIA A100-SXM4-80GB", memoryBytes: 81920 * 2 ** 20 },
  ]);
  assert.equal(facts.scheduler, "slurm");
  assert.equal(facts.lilacVersion, "abc123");
  assert.equal(facts.os, process.platform);
  assert.ok(facts.cpus > 0 && facts.memoryBytes > 0);
});

test("a machine without the tools has no GPUs, no scheduler, and no sandbox", async () => {
  const facts = await readFacts({}, () => Promise.reject(new Error("ENOENT")));
  assert.deepEqual(facts.gpus, []);
  assert.equal(facts.scheduler, null);
  assert.equal(facts.sandbox, "unavailable");
  assert.ok(facts.lilacVersion);
});
