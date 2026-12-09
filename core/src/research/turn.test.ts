import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";
import { Orchestrator } from "../orchestrator.js";
import { openProject } from "../project.js";
import { Trace } from "../trace.js";
import { parseCommit } from "./commit.js";
import { openResearch } from "./tree.js";

const exec = promisify(execFile);

test("an echo turn commits on the question branch", { timeout: 20_000 }, async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "lilac-turn-"));
  await writeFile(path.join(dir, "note.md"), "# Note\n");
  const project = await openProject(dir);
  const research = await openResearch(dir);
  const trace = new Trace();
  const orchestrator = new Orchestrator(project, trace, async (turn) => {
    await research.commitTurn(turn);
  });
  try {
    const question = await research.ensureQuestion(
      "how-does-damping-shape-the-envelope",
      "How does damping shape the envelope?",
    );
    await research.addTask(question.id, "Fit gamma to the target amplitude.", { id: "fit-gamma" });
    await orchestrator.route("@echo Fit gamma.");

    const { stdout: branch } = await exec("git", ["-C", dir, "branch", "--show-current"]);
    assert.equal(branch.trim(), question.branch);

    const { stdout: author } = await exec("git", [
      "-C",
      dir,
      "log",
      "-1",
      "--format=%an%n%ae",
      question.branch,
    ]);
    assert.equal(author, "lilac\nlilac@local\n");

    const { stdout: message } = await exec("git", ["-C", dir, "log", "-1", "--format=%B", question.branch]);
    const parsed = parseCommit(message);
    assert.equal(parsed.subject, "Turn: Fit gamma.");
    assert.equal(parsed.trailers.Question, question.id);
    assert.equal(parsed.trailers.Task, "fit-gamma");
    assert.equal(parsed.trailers.Agent, "echo");
    assert.equal(parsed.trailers.Status, "done");
    assert.match(parsed.trailers.Session ?? "", /\S/);
    assert.match(parsed.trailers.Run ?? "", /\S/);
    assert.notEqual(parsed.trailers.Session, parsed.trailers.Run);

    const history = await research.history(question.id);
    assert.equal(history[0]?.agent, "echo");
    assert.equal(history[0]?.hash.length, 40);
    assert.ok(trace.events.some((event) => event.kind === "stop"));
  } finally {
    await orchestrator.close();
    project.close();
    await rm(dir, { recursive: true, force: true });
  }
});
