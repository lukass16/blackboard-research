import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { startFakeGraphs } from "../graph/fake-graphs.test-helper.js";
import { controlPlane } from "../remote/api.js";
import { nodeFetch } from "../remote/net.js";
import { openPdfConversions } from "./convert.js";

async function scratch() {
  const server = await startFakeGraphs();
  const remote = controlPlane({ server: server.origin, token: "token-test", fetch: nodeFetch });
  const root = await realpath(await mkdtemp(path.join(tmpdir(), "lilac-convert-")));
  await mkdir(path.join(root, "papers"));
  return {
    server,
    root,
    conversions: openPdfConversions({ root }, async () => ({ remote })),
    clean: async () => {
      await server.close();
      await rm(root, { recursive: true, force: true });
    },
  };
}

test("a project PDF converts on its own, and its artefact is saved next to it once ready", async () => {
  const { server, root, conversions, clean } = await scratch();
  const pdf = "%PDF-1.7\nattention";
  const id = createHash("sha256").update(pdf).digest("hex");
  await writeFile(path.join(root, "papers", "attention.pdf"), pdf);

  // Never converted: the viewer's first question gets no state, and makes no job.
  assert.deepEqual(await conversions.conversion("papers/attention.pdf"), {});
  assert.deepEqual(await conversions.convert("papers/attention.pdf"), { state: "queued" });
  assert.deepEqual(server.conversion(id), { state: "queued", title: "attention", arxiv: undefined });
  assert.deepEqual(await conversions.conversion("papers/attention.pdf"), { state: "queued" });

  server.finishConversion(id, "<html><body><p>Converted</p></body></html>");
  const ready = await conversions.conversion("papers/attention.pdf");
  assert.deepEqual(ready, { state: "ready", artefact: "papers/attention.html" });
  assert.match(await readFile(path.join(root, "papers", "attention.html"), "utf8"), /Converted/);

  // The saved artefact answers from disk: no second job, no network.
  const before = server.requests.length;
  assert.deepEqual(await conversions.convert("papers/attention.pdf"), ready);
  assert.equal(server.requests.length, before);
  await clean();
});

test("an arXiv-named PDF names its id, and only project PDFs convert", async () => {
  const { server, root, conversions, clean } = await scratch();
  await writeFile(path.join(root, "papers", "2006.11239v2.pdf"), "%PDF-1.7\ndiffusion");
  await conversions.convert("papers/2006.11239v2.pdf");
  assert.match(server.requests.at(-1)?.url ?? "", /arxiv=2006.11239&|arxiv=2006.11239$/);
  await assert.rejects(conversions.convert("../outside.pdf"), /Outside the project/);
  await assert.rejects(conversions.convert("notes.md"), /not a PDF/);
  await clean();
});

test("converting signed out says how to sign in; asking signed out stays quiet", async () => {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), "lilac-convert-")));
  await writeFile(path.join(root, "a.pdf"), "%PDF-1.7\na");
  const conversions = openPdfConversions({ root }, async () => undefined);
  await assert.rejects(conversions.convert("a.pdf"), /lilac login/);
  assert.deepEqual(await conversions.conversion("a.pdf"), {});
  await rm(root, { recursive: true, force: true });
});
