import assert from "node:assert/strict";
import { chmod, mkdtemp, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  DEFAULT_SERVER,
  normalizeServer,
  readAccount,
  readCredential,
  resolveServer,
  saveCredential,
  saveServer,
} from "./account.js";

test("server addresses are https origins; plain http only on loopback", () => {
  assert.equal(normalizeServer("lilac.example.edu/"), "https://lilac.example.edu");
  assert.equal(normalizeServer("https://lilac.example.edu:8443/api"), "https://lilac.example.edu:8443");
  assert.equal(normalizeServer("http://127.0.0.1:9000"), "http://127.0.0.1:9000");
  assert.throws(() => normalizeServer("http://lilac.example.edu"), /must use https/);
  assert.throws(() => normalizeServer("ftp://x"), /must use https/);
});

test("the env wins over the saved server, which wins over Lilac's own", () => {
  assert.equal(resolveServer({}, {}), DEFAULT_SERVER);
  assert.equal(resolveServer({ server: "https://a.example" }, {}), "https://a.example");
  assert.equal(
    resolveServer({ server: "https://a.example" }, { LILAC_SERVER: "b.example" }),
    "https://b.example",
  );
});

test("credentials are kept per server in an owner-only file", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "lilac-account-"));
  await saveServer(dir, "https://lab.example");
  await saveCredential(dir, "https://lab.example", { token: "t1", machineId: "m1" });
  await saveCredential(dir, DEFAULT_SERVER, { token: "t2" });
  assert.equal((await stat(path.join(dir, "account.json"))).mode & 0o777, 0o600);
  assert.equal((await readCredential(dir, "https://lab.example", {}))?.token, "t1");
  await saveCredential(dir, "https://lab.example", undefined);
  const account = await readAccount(dir);
  assert.equal(account.server, "https://lab.example");
  assert.deepEqual(Object.keys(account.credentials ?? {}), [DEFAULT_SERVER]);
  // Back to the default server.
  assert.equal((await saveServer(dir, undefined)).server, undefined);
});

test("a token file wins over the saved login", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "lilac-account-"));
  const file = path.join(dir, "token");
  await writeFile(file, "from-file\n");
  await saveCredential(dir, DEFAULT_SERVER, { token: "saved" });
  assert.equal((await readCredential(dir, DEFAULT_SERVER, { LILAC_TOKEN_FILE: file }))?.token, "from-file");
});

test("a credential file other users can read is refused", async (t) => {
  if (process.platform === "win32") return t.skip("POSIX modes");
  const dir = await mkdtemp(path.join(tmpdir(), "lilac-account-"));
  await saveCredential(dir, DEFAULT_SERVER, { token: "t" });
  await chmod(path.join(dir, "account.json"), 0o644);
  await assert.rejects(readAccount(dir), /readable by other users/);
});
