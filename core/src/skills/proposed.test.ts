import assert from "node:assert/strict";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { readProfile } from "../profiles/store.js";
import type { CoreCall } from "../research/mcp.js";
import { listLibrary } from "./library.js";
import { callSkillTool, SKILL_TOOLS } from "./mcp.js";
import { listProposals } from "./proposed.js";
import { skillProposalHandlers } from "./rpc.js";
import { readLock, skillsDir } from "./skills.js";

const draft = { name: "run-sweep", description: "Run a damping sweep.", text: "1. Pick gamma.\n2. Run it." };

const inTemp = async (
  run: (root: string, handlers: ReturnType<typeof skillProposalHandlers>) => Promise<void>,
) => {
  const root = await mkdtemp(path.join(tmpdir(), "lilac-learned-"));
  const handlers = skillProposalHandlers(
    root,
    (name) => {
      if (name !== "Lead") throw new Error(`${name} is not a member`);
      return name;
    },
    () => {},
  );
  try {
    await run(root, handlers);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
};

test("a proposal waits outside the library until a person accepts it", () =>
  inTemp(async (root, handlers) => {
    const call = ((method: string, params: never) =>
      (handlers as Record<string, (p: never) => unknown>)[method](params)) as CoreCall;
    const reply = await callSkillTool("propose_skill", draft, call, "Lead");
    assert.match(String(reply), /becomes yours when a person accepts/);
    assert.equal((await listProposals(root, "Lead")).length, 1);
    // Not listed, not assigned.
    assert.deepEqual(
      (await listLibrary(root)).filter((skill) => skill.name === "run-sweep"),
      [],
    );
    assert.deepEqual((await readProfile(root, "Lead")).skills, []);

    await handlers["skills/accept"]({ agent: "Lead", name: "run-sweep" });
    const [skill] = (await listLibrary(root)).filter((item) => item.name === "run-sweep");
    assert.equal(skill.source, "agent:Lead");
    assert.deepEqual((await readLock(root))["run-sweep"], { source: "agent:Lead" });
    assert.deepEqual((await readProfile(root, "Lead")).skills, ["project/run-sweep"]);
    assert.deepEqual(await listProposals(root, "Lead"), []);
    assert.ok((await readdir(skillsDir(root))).includes("run-sweep"));
  }));

test("dismiss drops it, and a bad draft, a taken name or a fourth waiting proposal is refused", () =>
  inTemp(async (root, handlers) => {
    await handlers["skills/propose"]({ agent: "Lead", ...draft });
    assert.deepEqual(await handlers["skills/dismiss"]({ agent: "Lead", name: "run-sweep" }), []);

    await assert.rejects(
      async () => handlers["skills/propose"]({ agent: "Lead", ...draft, name: "Bad Name" }),
      /lowercase/,
    );
    await assert.rejects(
      async () => handlers["skills/propose"]({ agent: "Lead", ...draft, description: " " }),
      /description/,
    );
    await assert.rejects(
      async () => handlers["skills/propose"]({ agent: "Nobody", ...draft }),
      /not a member/,
    );

    for (const name of ["a-one", "a-two", "a-three"])
      await handlers["skills/propose"]({ agent: "Lead", ...draft, name });
    await assert.rejects(
      async () => handlers["skills/propose"]({ agent: "Lead", ...draft, name: "a-four" }),
      /3 of your/,
    );
    // The same name again is a revision, not a fourth.
    await handlers["skills/propose"]({ agent: "Lead", ...draft, name: "a-one", text: "Better." });
    assert.equal((await listProposals(root, "Lead")).find((item) => item.name === "a-one")?.text, "Better.");

    await handlers["skills/accept"]({ agent: "Lead", name: "a-one" });
    await assert.rejects(
      async () => handlers["skills/propose"]({ agent: "Lead", ...draft, name: "a-one" }),
      /already a project skill/,
    );
  }));

test("propose_skill is a member tool, and only the tool list of members carries it", async () => {
  assert.deepEqual(
    SKILL_TOOLS.map((tool) => tool.name),
    ["propose_skill"],
  );
  const call = (() => {
    throw new Error("unreachable");
  }) as CoreCall;
  await assert.rejects(callSkillTool("propose_skill", draft, call), /only for channel members/);
  assert.equal(await callSkillTool("remember", {}, call, "Lead"), undefined);
});
