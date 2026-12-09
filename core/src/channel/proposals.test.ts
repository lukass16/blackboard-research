import assert from "node:assert/strict";
import { mkdtemp, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { Trace } from "../trace.js";
import { Channel } from "./engine.js";
import { callChannelTool } from "./mcp.js";
import { AgentProposals, openAgentProposals, PENDING_MAX, PROPOSALS_FILE } from "./proposals.js";
import { rosterFromConfig } from "./roster.js";

const members = rosterFromConfig({});
const context = { members, skills: ["project/derive-check"], graphs: ["papers"] };
const draft = { name: "Prover", role: "Checks derivations", harness: "codex" as const };

const store = () =>
  new AgentProposals(
    [],
    () => {},
    () => 1,
  );

test("a proposal waits as pending and carries its skills, graphs and reason", async () => {
  const proposals = store();
  const { id } = await proposals.propose(
    {
      by: "Lead",
      draft,
      skills: ["project/derive-check"],
      graphs: ["papers"],
      reason: "Derivations need a second look.",
    },
    context,
  );
  assert.deepEqual(proposals.get(id), {
    id,
    by: "Lead",
    at: 1,
    status: "pending",
    draft: { ...draft, color: proposals.get(id).draft.color },
    skills: ["project/derive-check"],
    graphs: ["papers"],
    reason: "Derivations need a second look.",
  });
});

test("a proposal made on a thread turn remembers the thread", async () => {
  const proposals = store();
  const { id } = await proposals.propose({ by: "Lead", draft, reason: "why", thread: "7" }, context);
  assert.equal(proposals.get(id).thread, "7");
});

test("each proposal gets its own unused color, kept when accepted", async () => {
  const proposals = store();
  const first = await proposals.propose(
    { by: "Lead", draft: { ...draft, name: "A1" }, reason: "why" },
    context,
  );
  const second = await proposals.propose(
    { by: "Lead", draft: { ...draft, name: "A2" }, reason: "why" },
    context,
  );
  const colors = [
    ...members.map((member) => member.color),
    proposals.get(first.id).draft.color,
    proposals.get(second.id).draft.color,
  ];
  assert.equal(new Set(colors).size, colors.length);
});

test("only the coordinator proposes", async () => {
  await assert.rejects(
    store().propose({ by: "Theory", draft, reason: "x" }, context),
    /Only the coordinator proposes agents/,
  );
});

test("a proposal is checked like a manual create: name, duplicate, skill, graph", async () => {
  const proposals = store();
  const propose = (over: object, extra = {}) =>
    proposals.propose({ by: "Lead", draft: { ...draft, ...over }, reason: "why", ...extra }, context);
  await assert.rejects(propose({ name: "two words" }), /must be one @mention/);
  await assert.rejects(propose({ name: "theory" }), /duplicated/);
  await assert.rejects(propose({}, { skills: ["project/missing"] }), /No skill project\/missing/);
  await assert.rejects(propose({}, { graphs: ["nope"] }), /No graph nope/);
  assert.deepEqual(proposals.list(), []);
});

test("at most three wait, and a dismissed name cannot come back", async () => {
  const proposals = store();
  for (const name of ["A1", "A2", "A3"])
    await proposals.propose({ by: "Lead", draft: { ...draft, name }, reason: "why" }, context);
  await assert.rejects(
    proposals.propose({ by: "Lead", draft: { ...draft, name: "A4" }, reason: "why" }, context),
    new RegExp(`${PENDING_MAX} proposals`),
  );
  const [first] = proposals.list();
  await proposals.resolve(first.id, "dismissed");
  await assert.rejects(
    proposals.propose({ by: "Lead", draft: { ...draft, name: "a1" }, reason: "why" }, context),
    /already proposed or was dismissed/,
  );
});

test("an answered proposal cannot be answered again", async () => {
  const proposals = store();
  const { id } = await proposals.propose({ by: "Lead", draft, reason: "why" }, context);
  await proposals.resolve(id, "created", { ...draft, name: "Prover2" });
  assert.equal(proposals.get(id).draft.name, "Prover2");
  await assert.rejects(proposals.resolve(id, "dismissed"), /Already created/);
});

test("proposals are saved and read back after a restart", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "lilac-proposals-"));
  const seen: number[] = [];
  const first = await openAgentProposals(root, (all) => seen.push(all.length));
  const { id } = await first.propose({ by: "Lead", draft, reason: "why" }, context);
  assert.deepEqual(seen, [1]);
  assert.ok((await readFile(path.join(root, PROPOSALS_FILE), "utf8")).includes(id));
  const second = await openAgentProposals(root, () => {});
  assert.equal(second.get(id).draft.name, "Prover");
});

test("propose_agent forwards the draft to the core and returns the note", async () => {
  const calls: Array<{ method: string; params: unknown }> = [];
  const note = await callChannelTool(
    "propose_agent",
    { name: "Prover", harness: "codex", role: "Checks", skills: "project/derive-check", reason: "why" },
    async (method, params) => {
      calls.push({ method, params });
      return { id: "p1", note: "Waiting." };
    },
    "Lead",
  );
  assert.equal(note, "Waiting.");
  assert.deepEqual(calls, [
    {
      method: "agents/propose",
      params: {
        by: "Lead",
        draft: { name: "Prover", harness: "codex", role: "Checks" },
        skills: ["project/derive-check"],
        graphs: [],
        reason: "why",
      },
    },
  ]);
});

test("the proposal line is a Lead line to the user that carries the proposal id", () => {
  const channel = new Channel({
    roster: members,
    trace: new Trace(),
    readSummary: async () => "",
    cwd: async () => "/project",
    run: async () => "",
    emit: () => {},
    now: () => 0,
  });
  channel.announceProposal("Lead", "Derivations need a second look.", "p1");
  assert.deepEqual(
    channel.history().map(({ from, to, kind, text, proposal }) => ({ from, to, kind, text, proposal })),
    [{ from: "Lead", to: "user", kind: "say", text: "Derivations need a second look.", proposal: "p1" }],
  );
});

test("edit_agent switches every named agent to one opencode model through agents/edit", async () => {
  const calls: Array<{ method: string; params: unknown }> = [];
  const call = async (method: string, params: unknown) => {
    calls.push({ method, params });
    return method === "agents/roster" ? members : {};
  };
  const note = await callChannelTool(
    "edit_agent",
    { agents: ["Theory", "Numerics"], harness: "opencode", provider: "openrouter", model: "x/y" },
    call,
    "Lead",
  );
  const edits = calls.filter((item) => item.method === "agents/edit");
  assert.equal(edits.length, 2);
  const [first] = edits.map((item) => (item.params as { next: unknown }).next);
  assert.deepEqual(first, {
    name: "Theory",
    role: members.find((member) => member.name === "Theory")?.role,
    harness: "opencode",
    provider: "openrouter",
    model: "x/y",
    color: members.find((member) => member.name === "Theory")?.color,
  });
  assert.match(String(note), /Numerics: opencode openrouter x\/y/);
});

test("edit_agent is refused for a worker", async () => {
  await assert.rejects(
    callChannelTool("edit_agent", { agents: ["Theory"], model: "m" }, async () => members, "Theory"),
    /Only the coordinator/,
  );
});
