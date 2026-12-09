import assert from "node:assert/strict";
import { mkdtemp, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { parse } from "smol-toml";
import {
  accessDirectories,
  grantOf,
  mergeOpenCodeAccess,
  nextAccess,
  pathGranted,
  readAccess,
  saveAccess,
  withCodexAccess,
  writeAccessToml,
} from "./access.js";
import { readProjectFile, writeProjectFile } from "./agents/session.js";
import type { ProjectConfig } from "./project.js";

async function tempDir(prefix: string) {
  // macOS tmpdir is a symlink (/var -> /private/var). The code compares real paths.
  return realpath(await mkdtemp(path.join(tmpdir(), prefix)));
}

test("absent access is the project only, and a folder inside it is not an extra grant", async () => {
  const root = await tempDir("lilac-access-");
  const outside = await tempDir("lilac-access-out-");
  try {
    assert.deepEqual(readAccess(undefined, root), { scope: "project", dirs: [] });
    assert.deepEqual(accessDirectories(grantOf(readAccess(undefined, root))), []);
    const stored = readAccess({ scope: "folders", dirs: [root, outside] }, root);
    assert.equal(stored.scope, "folders");
    assert.deepEqual(stored.dirs, [outside]);
    assert.deepEqual(grantOf({ scope: "machine", dirs: [outside] }), { scope: "machine", dirs: [] });
    assert.throws(() => readAccess({ scope: "yolo" }, root), /scope must be project, folders, or machine/);
  } finally {
    await rm(root, { recursive: true });
    await rm(outside, { recursive: true });
  }
});

test("a granted folder can be read, a link out of it cannot, and a write still needs full access", async () => {
  const root = await tempDir("lilac-access-root-");
  const extra = await tempDir("lilac-access-extra-");
  const secret = await tempDir("lilac-access-secret-");
  try {
    await writeFile(path.join(extra, "note.txt"), "hello\n");
    await writeFile(path.join(secret, "hidden.txt"), "nope\n");
    await symlink(path.join(secret, "hidden.txt"), path.join(extra, "link.txt"));
    const grant = { scope: "folders" as const, dirs: [extra] };
    assert.equal(
      await readProjectFile(root, path.join(extra, "note.txt"), null, null, false, grant),
      "hello\n",
    );
    await assert.rejects(
      readProjectFile(root, path.join(extra, "link.txt"), null, null, false, grant),
      /Outside/,
    );
    await assert.rejects(
      writeProjectFile(root, path.join(extra, "note.txt"), "changed\n"),
      /Outside the project/,
    );
    assert.equal(await readFile(path.join(extra, "note.txt"), "utf8"), "hello\n");
    assert.equal(pathGranted({ scope: "machine", dirs: [] }, root, path.join(extra, "note.txt")), true);
    assert.equal(
      pathGranted({ scope: "machine", dirs: [] }, root, path.join(homedir(), ".ssh", "id_rsa")),
      false,
    );
    assert.equal(pathGranted({ scope: "project", dirs: [extra] }, root, path.join(extra, "note.txt")), false);
  } finally {
    await rm(root, { recursive: true });
    await rm(extra, { recursive: true });
    await rm(secret, { recursive: true });
  }
});

test("saving access rewrites only that table", async () => {
  const root = await tempDir("lilac-access-toml-");
  const extra = await tempDir("lilac-access-toml-out-");
  try {
    const original = '[permissions]\n# keep\nmode = "ask"\n\n[network]\nmode = "off"\n';
    await writeFile(path.join(root, "lilac.toml"), original);
    const project: { root: string; config: ProjectConfig } = { root, config: {} };
    await saveAccess(project, { scope: "folders", dirs: [extra] });
    const text = await readFile(path.join(root, "lilac.toml"), "utf8");
    assert.match(text, /# keep/);
    assert.match(text, /\[network\]\nmode = "off"/);
    const parsed = parse(text) as {
      access?: { scope?: string; dirs?: string[] };
      permissions?: { mode?: string };
    };
    assert.equal(parsed.access?.scope, "folders");
    assert.deepEqual(parsed.access?.dirs, [extra]);
    assert.equal(parsed.permissions?.mode, "ask");
    assert.deepEqual(project.config.access, { scope: "folders", dirs: [extra] });
    await assert.rejects(
      nextAccess(
        root,
        { scope: "folders", dirs: [extra] },
        {
          dirs: [extra, path.join(tmpdir(), "lilac-no-such-folder")],
        },
      ),
      /Choose a folder/,
    );
  } finally {
    await rm(root, { recursive: true });
    await rm(extra, { recursive: true });
  }
});

test("a folder already in the project is refused, and a known folder can be dropped after it is gone", async () => {
  const root = await tempDir("lilac-access-add-");
  const extra = await tempDir("lilac-access-add-out-");
  try {
    await assert.rejects(
      nextAccess(root, { scope: "project", dirs: [] }, { dirs: [root] }),
      /already in the project/,
    );
    await rm(extra, { recursive: true });
    const kept = await nextAccess(root, { scope: "folders", dirs: [extra] }, { dirs: [extra] });
    assert.deepEqual(kept.dirs, [extra]);
    const cleared = await nextAccess(root, kept, { scope: "project" });
    assert.deepEqual(cleared, { scope: "project", dirs: [extra] });
  } finally {
    await rm(root, { recursive: true, force: true });
    await rm(extra, { recursive: true, force: true });
  }
});

test("codex gains writable roots and opencode allows the read but still asks before a write", () => {
  const codex = JSON.parse(
    withCodexAccess(JSON.stringify({ model: "gpt-5.5", developer_instructions: "Stay." }), ["/data"]) ?? "",
  ) as {
    model: string;
    developer_instructions: string;
    sandbox_workspace_write: { writable_roots: string[] };
  };
  assert.equal(codex.model, "gpt-5.5");
  assert.equal(codex.developer_instructions, "Stay.");
  assert.deepEqual(codex.sandbox_workspace_write.writable_roots, ["/data"]);
  assert.equal(withCodexAccess(JSON.stringify({ model: "gpt-5.5" }), []), undefined);

  const reading = JSON.parse(
    mergeOpenCodeAccess(JSON.stringify({ model: "a/b" }), "agent", "default", {
      scope: "folders",
      dirs: ["/data"],
    }) ?? "",
  ) as {
    model: string;
    permission: { external_directory: Record<string, string>; edit: Record<string, string> };
  };
  assert.equal(reading.model, "a/b");
  assert.equal(reading.permission.external_directory["/data"], "allow");
  assert.equal(reading.permission.external_directory["/data/*"], "allow");
  assert.equal(reading.permission.edit["/data/**"], "ask");

  const asking = JSON.parse(
    mergeOpenCodeAccess(undefined, "ask", "default", { scope: "folders", dirs: ["/data"] }) ?? "",
  ) as { permission: { edit: Record<string, string> } };
  assert.equal(asking.permission.edit["/data/**"], "deny");

  const machine = JSON.parse(
    mergeOpenCodeAccess(undefined, "agent", "default", { scope: "machine", dirs: [] }) ?? "",
  ) as { permission: { external_directory: string } };
  assert.equal(machine.permission.external_directory, "allow");

  const full = JSON.parse(
    mergeOpenCodeAccess(JSON.stringify({ model: "a/b" }), "agent", "full", {
      scope: "folders",
      dirs: ["/data"],
    }) ?? "",
  ) as { permission: string; model: string };
  assert.equal(full.permission, "allow");
  assert.equal(full.model, "a/b");
  assert.equal(
    mergeOpenCodeAccess(JSON.stringify({ model: "a/b" }), "agent", "default", { scope: "project", dirs: [] }),
    undefined,
  );
  const rewritten = parse(writeAccessToml('[network]\nmode = "off"\n', "machine", [])) as {
    access?: { scope?: string; dirs?: string[] };
    network?: { mode?: string };
  };
  assert.equal(rewritten.access?.scope, "machine");
  assert.deepEqual(rewritten.access?.dirs, []);
  assert.equal(rewritten.network?.mode, "off");
});

test("the whole computer is not handed to a harness as one writable root", () => {
  assert.deepEqual(accessDirectories({ scope: "machine", dirs: [] }), []);
  assert.deepEqual(accessDirectories({ scope: "folders", dirs: ["/data"] }), ["/data"]);
});
