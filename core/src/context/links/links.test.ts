import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { Http } from "../../literature/http.js";
import { openLiterature } from "../../literature/literature.js";
import { openProject } from "../../project.js";
import { networkGate, networkPolicy } from "../../sandbox/network.js";
import { openLinks } from "./links.js";
import { htmlToMarkdown } from "./page.js";

const PAGE = `<html><head><title>Fiber &amp; traps</title><style>p{}</style></head>
<body><nav>Menu</nav><main><h1>Temporal trapping</h1>
<p>Pulses trap <strong>one another</strong> through XPM. See <a href="/more">more</a>.</p>
<ul><li>First</li><li>Second</li></ul><pre>x = 1</pre></main><footer>Copyright</footer></body></html>`;

const ATOM = `<feed xmlns="http://www.w3.org/2005/Atom"><entry>
  <id>http://arxiv.org/abs/2105.01234v2</id><published>2021-05-04T10:00:00Z</published>
  <title>Trapping</title><summary>Pulses trap one another.</summary>
  <author><name>Ada Lovelace</name></author></entry></feed>`;

/** A local web server: `/page` (HTML), `/moved` (redirect), `/doc.pdf`, and a counter of hits. */
async function webServer() {
  const hits: string[] = [];
  const server: Server = createServer((request, response) => {
    hits.push(request.url ?? "");
    if (request.url === "/page") {
      response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(PAGE);
    } else if (request.url === "/moved") {
      response.writeHead(302, { location: "/page" }).end();
    } else if (request.url === "/elsewhere") {
      response.writeHead(302, { location: `http://localhost:${port}/page` }).end();
    } else if (request.url === "/doc.pdf") {
      response.writeHead(200, { "content-type": "application/pdf" }).end("%PDF-1.4 binary");
    } else {
      response.writeHead(404).end();
    }
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const { port } = server.address() as AddressInfo;
  return {
    host: `127.0.0.1:${port}`,
    origin: `http://127.0.0.1:${port}`,
    port,
    hits,
    close: () => server.close(),
  };
}

/** A project with `lilac.toml`, a real `Http` that answers arXiv from a canned feed, and a recording gate. */
async function setup(toml = "") {
  const web = await webServer();
  const dir = await mkdtemp(path.join(tmpdir(), "lilac-links-"));
  await writeFile(path.join(dir, "lilac.toml"), toml);
  const project = await openProject(dir);
  const http = new Http(
    (url, init) => (url.includes("export.arxiv.org") ? Promise.resolve(arxivReply()) : fetch(url, init)),
    {},
    async () => {},
  );
  const literature = await openLiterature(project.root, http);
  const asked: string[] = [];
  // The real gate, with an empty allowlist: every host asks, and the test answers yes.
  const gate = networkGate(networkPolicy({ mode: "ask" }), async (host, port) => {
    asked.push(port ? `${host}:${port}` : host);
    return true;
  });
  const changes: number[] = [];
  const links = openLinks({ project, literature, http, gate, onChange: () => changes.push(changes.length) });
  const close = async () => {
    web.close();
    project.close();
    await rm(dir, { recursive: true, force: true });
  };
  return { web, dir, project, links, literature, asked, changes, close };
}

const arxivReply = () => ({ ok: true, status: 200, text: async () => ATOM });

test("HTML becomes Markdown: headings, links, lists, code; navigation and styles are dropped", () => {
  const markdown = htmlToMarkdown(PAGE, "https://example.org/a/page");
  assert.match(markdown, /^# Temporal trapping/);
  assert.match(
    markdown,
    /Pulses trap \*\*one another\*\* through XPM\. See \[more\]\(https:\/\/example\.org\/more\)\./,
  );
  assert.match(markdown, /- First\n- Second/);
  assert.match(markdown, /```\nx = 1\n```/);
  assert.doesNotMatch(markdown, /Menu|Copyright|p\{\}/);
});

test("adding a link saves it in lilac.toml, fetches the page, and caches it as Markdown", async () => {
  const t = await setup('# my settings\n[agents.echo]\ncommand = "x"\n');
  try {
    await t.links.fetch(await t.links.add(`${t.web.origin}/page`));

    const toml = await readFile(path.join(t.dir, "lilac.toml"), "utf8");
    assert.match(
      toml,
      /^# my settings\n\[agents\.echo\]\ncommand = "x"\n\n\[context\]\nlinks = \[\n {2}"http:\/\/127\.0\.0\.1:\d+\/page",\n\]\n$/,
    );
    assert.deepEqual(t.project.config.context?.links, [`${t.web.origin}/page`]);

    const [link] = await t.links.list();
    assert.equal(link?.state, "cached");
    assert.equal(link?.title, "Fiber & traps");
    // The provider's view: title, url, one-line summary, and the cached file, a row of the library graph.
    const [entry] = await t.links.cached();
    assert.equal(entry?.file, ".lilac/graphs/library/items/fiber-traps.md");
    const cached = await readFile(path.join(t.dir, entry?.file ?? ""), "utf8");
    assert.match(cached, /title: Fiber & traps/);
    assert.match(cached, new RegExp(`cite: ${link?.sourceId}`));
    assert.match(cached, /# Temporal trapping/);
    assert.match(entry?.summary ?? "", /^Pulses trap/);
    // Fetching started and finished: two change notices.
    assert.equal(t.changes.length, 2);
  } finally {
    await t.close();
  }
});

test("a host outside the allowlist asks first; a refusal leaves the link in error", async () => {
  const t = await setup();
  try {
    const refused = openLinks({
      project: t.project,
      literature: t.literature,
      http: new Http(),
      gate: networkGate(networkPolicy({ mode: "allowlist" }), async () => false),
      onChange: () => {},
    });
    await refused.fetch(await refused.add(`${t.web.origin}/page`));
    const [link] = await refused.list();
    assert.equal(link?.state, "error");
    assert.match(link?.error ?? "", /127\.0\.0\.1:\d+ is not allowed/);
    assert.deepEqual(t.web.hits, []);

    await t.links.fetch(`${t.web.origin}/page`);
    assert.deepEqual(t.asked, ["127.0.0.1:" + t.web.port]);
    assert.equal((await t.links.list())[0]?.state, "cached");
  } finally {
    await t.close();
  }
});

test("a listed host passes without asking, and so does everything when the sandbox is off", async () => {
  const t = await setup();
  try {
    const ask = async () => assert.fail("should not ask");
    const listed = networkGate(networkPolicy({ mode: "allowlist", allow: [t.web.host] }), ask);
    const wildcard = networkGate(networkPolicy({ mode: "allowlist", allow: ["*.example.org"] }), ask);
    const off = networkGate(networkPolicy({ mode: "off" }), ask);
    assert.equal(await listed(t.web.host), true);
    assert.equal(await wildcard("docs.example.org"), true);
    assert.equal(await off("anything.test"), true);
  } finally {
    await t.close();
  }
});

test("a redirect to another host meets the gate again", async () => {
  const t = await setup();
  try {
    // 127.0.0.1 is allowed; the redirect lands on `localhost`, which is not.
    const http = new Http(fetch, {}, async () => {});
    const gate = networkGate(networkPolicy({ mode: "allowlist", allow: [t.web.host] }), async () => false);
    await assert.rejects(http.get(`${t.web.origin}/elsewhere`, gate), /localhost:\d+ is not allowed/);
    // A redirect inside the same host just works.
    assert.match((await http.get(`${t.web.origin}/moved`, gate)).body, /Temporal trapping/);
  } finally {
    await t.close();
  }
});

test("an arXiv link, by id or by PDF URL, is cached through the literature layer once", async () => {
  const t = await setup();
  try {
    await t.links.fetch(await t.links.add("arxiv:2105.01234"));
    await t.links.fetch(await t.links.add("https://arxiv.org/pdf/2105.01234v2.pdf"));
    const links = await t.links.list();
    assert.deepEqual(
      links.map((link) => [link.state, link.title]),
      [
        ["cached", "Trapping"],
        ["cached", "Trapping"],
      ],
    );
    assert.equal((await t.literature.sources.list()).length, 1);
    // arXiv is a literature host, so it never asks.
    assert.deepEqual(t.asked, []);
  } finally {
    await t.close();
  }
});

test("refresh re-caches a page under the same id; a PDF and a bad link report why", async () => {
  const t = await setup();
  try {
    const url = `${t.web.origin}/page`;
    await t.links.fetch(await t.links.add(url));
    const [first] = await t.links.list();
    await t.links.fetch(url);
    const [second] = await t.links.list();
    assert.equal(second?.sourceId, first?.sourceId);
    assert.equal((await t.literature.sources.list()).length, 1);

    await t.links.fetch(await t.links.add(`${t.web.origin}/doc.pdf`));
    assert.match((await t.links.list())[1]?.error ?? "", /PDF text is not read yet/);
    await t.links.fetch(await t.links.add(`${t.web.origin}/missing`));
    assert.match((await t.links.list())[2]?.error ?? "", /answered 404/);
    await assert.rejects(t.links.add("not a link"), /not a web address/);
  } finally {
    await t.close();
  }
});

test("removing a link unlists it but keeps the cached file, and edits only the links entry", async () => {
  const t = await setup(
    '[context]\n# keep me\nbudget = 500\nlinks = ["arxiv:2105.01234"]\n\n[network]\nmode = "off"\n',
  );
  try {
    await t.links.fetch(await t.links.add(`${t.web.origin}/page`));
    await t.links.remove("arxiv:2105.01234");
    const toml = await readFile(path.join(t.dir, "lilac.toml"), "utf8");
    assert.match(
      toml,
      /^\[context\]\n# keep me\nbudget = 500\nlinks = \[\n {2}"http:\/\/127\.0\.0\.1:\d+\/page",\n\]\n\n\[network\]\nmode = "off"\n$/,
    );
    assert.equal(t.project.config.context?.budget, 500);
    assert.equal((await t.links.list()).length, 1);
    assert.equal((await t.literature.sources.list()).length, 1);

    await t.links.remove(`${t.web.origin}/page`);
    assert.match(await readFile(path.join(t.dir, "lilac.toml"), "utf8"), /links = \[\]/);
    assert.deepEqual(await t.links.list(), []);
  } finally {
    await t.close();
  }
});
