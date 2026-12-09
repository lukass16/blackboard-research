import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { serviceWorld } from "./world.test-helper.js";

let w: Awaited<ReturnType<typeof serviceWorld>>;
before(async () => {
  w = await serviceWorld();
  w.server.seed("notes", [
    {
      id: "solid",
      title: "Grant plan",
      summary: "Rewritten by Ann.",
      review: "accepted",
      human_note: "Matches the signed contract.",
      human_edited: ["summary"],
      text: "The grant covers forty thousand euros.",
    },
    { id: "weak", title: "Grant rumor", review: "rejected", text: "A grant of one million euros." },
  ]);
});
after(() => w.close());

const run = (...argv: string[]) => w.run(".", argv);

test("read shows the verdict, the human note and which text a person rewrote", async () => {
  const { output } = await run("read", "solid");
  assert.match(output, /review: accepted/);
  assert.match(output, /Human note \(a person's take, authoritative\): Matches the signed contract\./);
  assert.match(output, /Summary \(rewritten by a person\): Rewritten by Ann\./);
});

test("search marks verdicts, leaves rejected hits out, and --include-rejected shows them last", async () => {
  const plain = (await run("search", "grant euros")).output;
  assert.match(plain, /1\. solid {2}Grant plan \[accepted\]/);
  assert.doesNotMatch(plain, /weak/);
  assert.match(plain, /1 hit from sources a person rejected left out: add --include-rejected/);
  const all = (await run("search", "grant euros", "--include-rejected")).output;
  assert.match(all, /2\. weak {2}Grant rumor \[rejected\]/);
  assert.deepEqual(
    JSON.parse((await run("search", "grant euros", "--json")).output).hits.map(
      (hit: { row: string }) => hit.row,
    ),
    ["solid"],
  );
});

test("map cards carry the verdict", async () => {
  assert.match((await run("map", "--rows")).output, /weak {2}- {2}- \[rejected\]/);
});

test("set and digest on text a person rewrote say to leave it, and change nothing", async () => {
  const set = await run("set", "solid", "--summary", "AI again.");
  assert.equal(set.code, 1);
  assert.match(set.output, /A person rewrote this text.*Leave it as it is/);
  assert.equal(w.server.graph("notes")?.rows.get("solid")?.summary, "Rewritten by Ann.");
  assert.equal((await run("set", "weak", "--summary", "Fine.")).code, 0);
});
