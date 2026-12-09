import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { isCloneUrl } from "../remote/wire.js";
import { openWorkerProjects } from "./projects.js";

const temp = () => mkdtemp(path.join(tmpdir(), "lilac-worker-projects-"));

test("held projects are the added folders plus Lilac projects under the root", async () => {
  const [config, root, elsewhere] = await Promise.all([temp(), temp(), temp()]);
  await mkdir(path.join(root, "plain"));
  const projects = openWorkerProjects(config, root);
  const created = await projects.create("Fiber Traps");
  assert.equal(created, path.join(root, "fiber-traps"));
  assert.ok(existsSync(path.join(created, "lilac.toml")));
  await projects.add(elsewhere);
  assert.deepEqual((await projects.list()).sort(), [created, elsewhere].sort());
  assert.ok(await projects.allows(path.join(root, "anything")));
  assert.ok(await projects.allows(elsewhere));
  assert.equal(await projects.allows("/etc"), false);
  assert.equal(await projects.allows(path.join(root, "..", "escape")), false);
});

test("create at a given path refuses a folder that has files", async () => {
  const [config, root, full] = await Promise.all([temp(), temp(), temp()]);
  await writeFile(path.join(full, "x"), "");
  const projects = openWorkerProjects(config, root);
  await assert.rejects(projects.create("x", full), /not empty/);
  await assert.rejects(projects.create("x", "relative/dir"), /absolute/);
});

test("clone takes https and ssh URLs only, and makes the clone a project", async () => {
  assert.ok(isCloneUrl("https://github.com/me/repo.git"));
  assert.ok(isCloneUrl("git@github.com:me/repo.git"));
  assert.equal(isCloneUrl("/home/me/repo"), false);
  assert.equal(isCloneUrl("ext::sh -c touch% /tmp/pwned"), false);
  const [config, root] = await Promise.all([temp(), temp()]);
  await assert.rejects(openWorkerProjects(config, root).clone("file:///tmp/x"), /Not an https or ssh/);
});

test("a clone that fails registers nothing", async () => {
  const [config, root] = await Promise.all([temp(), temp()]);
  const projects = openWorkerProjects(config, root);
  await assert.rejects(projects.clone("https://invalid.invalid/none.git"));
  assert.deepEqual(await projects.list(), []);
});
