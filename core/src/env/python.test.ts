import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { Orchestrator } from "../orchestrator.js";
import { openProject } from "../project.js";
import type { TraceEvent } from "../protocol.js";
import { Trace } from "../trace.js";
import {
  ENV_GITIGNORE,
  ensurePythonEnv,
  findUv,
  pythonVariables,
  startPythonEnv,
  UV_MISSING,
} from "./python.js";

const pyproject = `[project]
name = "sim"
version = "0.0.0"
requires-python = ">=3.11"
dependencies = ["numpy"]

[tool.uv]
package = false
`;

function agentText(events: TraceEvent[]) {
  let text = "";
  for (const event of events) {
    if (event.kind !== "update" || event.update.sessionUpdate !== "agent_message_chunk") continue;
    if (event.update.content.type === "text") text += event.update.content.text;
  }
  return text;
}

test("missing uv explains how to install it", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "lilac-env-"));
  await writeFile(path.join(dir, "pyproject.toml"), pyproject);
  try {
    await assert.rejects(
      () => ensurePythonEnv(dir, { ...process.env, PATH: path.join(dir, "missing-bin") }),
      (error: Error) => {
        assert.equal(error.message, UV_MISSING);
        assert.match(error.message, /brew install uv/);
        assert.match(error.message, /curl -LsSf https:\/\/astral.sh\/uv\/install.sh/);
        return true;
      },
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("a project without pyproject.toml has no managed environment", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "lilac-env-"));
  try {
    assert.equal(await ensurePythonEnv(dir), undefined);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("python variables put the venv bin first on PATH", () => {
  const variables = pythonVariables("/proj/.lilac/env", "/usr/bin");
  assert.equal(variables.VIRTUAL_ENV, "/proj/.lilac/env");
  assert.equal(variables.UV_PROJECT_ENVIRONMENT, "/proj/.lilac/env");
  assert.equal(variables.PATH, `/proj/.lilac/env/bin${path.delimiter}/usr/bin`);
});

test("an echo session command imports numpy from the project env", {
  timeout: 180_000,
  skip: (await findUv()) ? false : "uv is not installed",
}, async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "lilac-env-"));
  await writeFile(path.join(dir, "pyproject.toml"), pyproject);
  await writeFile(path.join(dir, "lilac.toml"), "");
  const script = await readFile(
    path.join(import.meta.dirname, "../../../examples/welcome/oscillator.py"),
    "utf8",
  );
  await writeFile(path.join(dir, "oscillator.py"), script);
  const project = await openProject(dir);
  const trace = new Trace();
  let orchestrator: Orchestrator | undefined;
  try {
    const python = await ensurePythonEnv(dir);
    assert.ok(python);
    const ignore = await readFile(path.join(dir, ".gitignore"), "utf8");
    assert.equal(ignore, ENV_GITIGNORE);
    // A second open leaves the ignore block once.
    await ensurePythonEnv(dir);
    assert.equal(await readFile(path.join(dir, ".gitignore"), "utf8"), ENV_GITIGNORE);

    orchestrator = new Orchestrator(project, trace, undefined, undefined, python.variables);
    // The command an agent would run: project `python`, which can import numpy.
    await orchestrator.route('@echo ! python -c "import numpy; print(numpy.__file__)"');
    const failed = trace.events.find((event) => event.kind === "error");
    assert.equal(failed, undefined, failed && failed.kind === "error" ? failed.message : "");
    assert.match(agentText(trace.events), /\.lilac\/env/);

    await orchestrator.route("@echo ! python oscillator.py");
    const scriptError = trace.events.find((event) => event.kind === "error");
    assert.equal(
      scriptError,
      undefined,
      scriptError && scriptError.kind === "error" ? scriptError.message : "",
    );
    assert.match(agentText(trace.events), /samples=601/);
  } finally {
    await orchestrator?.close();
    project.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("startPythonEnv returns at once, and fills the variables in place when the install is done", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "lilac-py-"));
  await writeFile(path.join(root, "pyproject.toml"), pyproject);
  // A uv that takes a moment, so the install is still running when startPythonEnv returns.
  const bin = path.join(root, "bin");
  await mkdir(bin);
  await writeFile(path.join(bin, "uv"), "#!/bin/sh\nsleep 0.3\n");
  await chmod(path.join(bin, "uv"), 0o755);

  const started = performance.now();
  const python = startPythonEnv(root, { PATH: `${bin}:/usr/bin:/bin` });
  assert.ok(performance.now() - started < 150, "did not wait for uv");
  assert.deepEqual(python.variables, {});

  await python.ready;
  assert.equal(python.variables.VIRTUAL_ENV, path.join(root, ".lilac", "env"));
  await rm(root, { recursive: true, force: true });
});

test("startPythonEnv reports a missing uv through ready, not by crashing", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "lilac-py-"));
  await writeFile(path.join(root, "pyproject.toml"), pyproject);
  const python = startPythonEnv(root, { PATH: "" });
  await assert.rejects(python.ready, /uv is not installed/);
  await rm(root, { recursive: true, force: true });
});

test("a project with no pyproject.toml has nothing to wait for", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "lilac-py-"));
  const python = startPythonEnv(root, { PATH: "" });
  await python.ready;
  assert.deepEqual(python.variables, {});
  await rm(root, { recursive: true, force: true });
});
