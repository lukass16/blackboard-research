import assert from "node:assert/strict";
import { mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileKeys, Keys } from "../models/keys.js";
import { openProject } from "../project.js";
import {
  buildMcpServers,
  filterMcpServers,
  formatToolBody,
  HARNESS_MCP,
  parseMcpEntry,
  removeToolTable,
  writeToolTable,
} from "./mcp.js";
import { openMcp } from "./mcp-config.js";
import { MCP_PRESETS, secretRef } from "./mcp-presets.js";
import { probeMcp } from "./mcp-probe.js";
import { echoAgent } from "./registry.js";
import { startSession } from "./session.js";

const SECRET = "stored-value";

test("a server is stdio or remote, and a raw token is refused", () => {
  const stdio = parseMcpEntry({
    command: "uvx",
    args: ["mcp-server-fetch"],
    env: { TOKEN: secretRef("TOKEN") },
  });
  assert.equal(stdio.ok, true);
  if (!stdio.ok) return;
  assert.equal(stdio.spec.transport, "stdio");
  assert.equal(formatToolBody(stdio.spec).includes(SECRET), false);

  const remote = parseMcpEntry({ url: "https://mcp.notion.com/mcp", agents: ["Lead"] });
  assert.equal(remote.ok, true);
  if (!remote.ok) return;
  assert.equal(remote.spec.transport, "http");
  assert.deepEqual(remote.spec.agents, ["Lead"]);

  assert.equal(parseMcpEntry({ command: "uvx", url: "https://example.com" }).ok, false);
  assert.throws(() =>
    parseMcpEntry({ url: "https://example.com", headers: { Authorization: "Bearer supersecret" } }),
  );
});

test("toml keeps surrounding comments, and the secret stays a reference", () => {
  const spec = parseMcpEntry({
    command: "npx",
    args: ["-y", "server"],
    env: { GITHUB_MCP_TOKEN: secretRef("GITHUB_MCP_TOKEN") },
    agents: ["Lead"],
  });
  assert.equal(spec.ok, true);
  if (!spec.ok) return;
  const original = '# keep me\n\n[network]\nmode = "off"\n';
  const written = writeToolTable(original, "github", spec.spec);
  assert.match(written, /# keep me/);
  assert.match(written, /mode = "off"/);
  assert.match(written, /\$\{GITHUB_MCP_TOKEN\}/);
  assert.equal(written.includes(SECRET), false);
  const removed = removeToolTable(written, "github");
  assert.equal(removed.includes("[tools.github]"), false);
  assert.match(removed, /# keep me/);
});

test("the builder fills a secret, drops a missing one, and follows each harness", () => {
  const tools = {
    notion: { url: "https://mcp.notion.com/mcp" },
    events: { url: "https://example.com/events", transport: "sse" },
    fetch: { command: "uvx", args: ["mcp-server-fetch"] },
    github: {
      url: "https://api.githubcopilot.com/mcp/",
      headers: { Authorization: `Bearer ${secretRef("GITHUB_MCP_TOKEN")}` },
    },
    quiet: { command: "npx", enabled: false },
    theory: { command: "uvx", agents: ["Theory"] },
  };
  const missing = buildMcpServers(tools, "Lead", () => undefined);
  assert.equal(JSON.stringify(missing.servers).includes(secretRef("GITHUB_MCP_TOKEN")), false);
  assert.equal(JSON.stringify(missing.servers).includes(SECRET), false);
  assert.ok(
    missing.problems.some(
      (problem) => problem.name === "github" && problem.reason === "needs GITHUB_MCP_TOKEN",
    ),
  );
  assert.deepEqual(missing.servers.map((server) => server.name).sort(), ["events", "fetch", "notion"]);

  const filled = buildMcpServers(tools, "Lead", (name) => (name === "GITHUB_MCP_TOKEN" ? SECRET : undefined));
  const github = filled.servers.find((server) => server.name === "github");
  assert.ok(github && "headers" in github);
  if (!github || !("headers" in github)) return;
  assert.equal(github.headers[0]?.value, `Bearer ${SECRET}`);
  assert.equal(
    filled.servers.some((server) => server.name === "quiet" || server.name === "theory"),
    false,
  );

  const theory = buildMcpServers(tools, "Theory", () => undefined);
  assert.ok(theory.servers.some((server) => server.name === "theory"));

  const caps = {
    "claude-code": ["events", "fetch", "github", "notion"],
    codex: ["fetch", "github", "notion"],
    opencode: ["events", "fetch", "github", "notion"],
  } as const;
  for (const [harness, expected] of Object.entries(caps)) {
    const { sent, skipped } = filterMcpServers(
      filled.servers,
      HARNESS_MCP[harness as keyof typeof HARNESS_MCP],
    );
    assert.deepEqual(sent.map((server) => server.name).sort(), [...expected].sort(), harness);
    if (harness === "codex")
      assert.deepEqual(
        skipped.map((skip) => skip.name),
        ["events"],
      );
    else assert.deepEqual(skipped, []);
  }
  const plain = filterMcpServers(filled.servers, undefined);
  assert.deepEqual(
    plain.sent.map((server) => server.name),
    ["fetch"],
  );
  assert.deepEqual(plain.skipped.map((skip) => skip.name).sort(), ["events", "github", "notion"]);
});

test("saving a server never writes the secret into toml or the user file", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "lilac-mcp-"));
  const project = await openProject(root);
  const keys = new Keys([fileKeys(path.join(root, "keys.json"))]);
  const userFile = path.join(root, "mcp.json");
  const mcp = openMcp({ project, keys, file: userFile });
  try {
    await keys.set("GITHUB_MCP_TOKEN", SECRET);
    await mcp.save({
      name: "github",
      scope: "project",
      enabled: true,
      transport: "http",
      url: "https://api.githubcopilot.com/mcp/",
      headers: { Authorization: `Bearer ${secretRef("GITHUB_MCP_TOKEN")}` },
      agents: ["Lead"],
    });
    await mcp.save({
      name: "notion",
      scope: "user",
      enabled: true,
      transport: "http",
      url: "https://mcp.notion.com/mcp",
    });
    const toml = await readFile(path.join(root, "lilac.toml"), "utf8");
    const user = await readFile(userFile, "utf8");
    assert.equal(toml.includes(SECRET), false);
    assert.equal(user.includes(SECRET), false);
    assert.match(toml, /\$\{GITHUB_MCP_TOKEN\}/);
    const listed = await mcp.list();
    assert.equal(listed.servers.find((server) => server.name === "github")?.secrets[0]?.source, "file");
    assert.equal(JSON.stringify(listed).includes(SECRET), false);
    const sent = await mcp.acpServers("Lead");
    const github = sent.find((server) => server.name === "github");
    assert.ok(github && "headers" in github && github.headers[0]?.value === `Bearer ${SECRET}`);
    assert.ok(sent.some((server) => server.name === "notion"));
    assert.equal(
      (await mcp.acpServers("Theory")).some((server) => server.name === "github"),
      false,
    );
  } finally {
    project.close();
    await rm(root, { recursive: true, force: true });
  }
});

test("presets cover work, research and basics, each with a summary", () => {
  const notion = MCP_PRESETS.find((preset) => preset.id === "notion");
  assert.equal(notion?.url, "https://mcp.notion.com/mcp");
  assert.equal(notion?.transport, "http");
  assert.equal(
    MCP_PRESETS.map((preset) => preset.id).join(","),
    "github,notion,linear,slack,google-drive,huggingface,pangram,arxiv,semantic-scholar,openalex,zotero,filesystem,fetch",
  );
  for (const preset of MCP_PRESETS) {
    assert.ok(preset.summary, preset.id);
    assert.ok(preset.transport === "stdio" ? preset.command : preset.url, preset.id);
  }
  assert.equal(JSON.stringify(MCP_PRESETS).includes(SECRET), false);
});

test("a stdio probe lists tools from a fake server", async () => {
  const script = `
    let buf = "";
    process.stdin.on("data", (chunk) => {
      buf += chunk;
      if (!buf.includes("tools/list")) return;
      const body = JSON.stringify({ jsonrpc: "2.0", id: 2, result: { tools: [{ name: "echo_tool" }] } });
      process.stdout.write("Content-Length: " + Buffer.byteLength(body) + "\\r\\n\\r\\n" + body);
    });
  `;
  const result = await probeMcp({
    name: "echo",
    command: process.execPath,
    args: ["-e", script],
    env: [{ name: "GITHUB_MCP_TOKEN", value: SECRET }],
  });
  assert.equal(result.ok, true);
  assert.deepEqual(result.tools, ["echo_tool"]);
  assert.equal(result.message.includes(SECRET), false);
});

test("an http probe lists tools from a local server and reports sign-in", async () => {
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      const message = JSON.parse(Buffer.concat(chunks).toString() || "{}") as { method?: string };
      if (req.url === "/denied") {
        res.writeHead(401);
        res.end("no");
        return;
      }
      if (message.method === "initialize") {
        res.setHeader("mcp-session-id", "s");
        res.end(JSON.stringify({ jsonrpc: "2.0", id: 1, result: {} }));
        return;
      }
      res.end(JSON.stringify({ jsonrpc: "2.0", id: 2, result: { tools: [{ name: "remote_tool" }] } }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  try {
    const ok = await probeMcp({
      type: "http",
      name: "local",
      url: `http://127.0.0.1:${port}/mcp`,
      headers: [{ name: "Authorization", value: `Bearer ${SECRET}` }],
    });
    assert.equal(ok.ok, true);
    assert.deepEqual(ok.tools, ["remote_tool"]);
    assert.equal(ok.message.includes(SECRET), false);
    const denied = await probeMcp({
      type: "http",
      name: "local",
      url: `http://127.0.0.1:${port}/denied`,
      headers: [],
    });
    assert.equal(denied.ok, false);
    assert.match(denied.message, /sign-in/i);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
});

test("session/new omits HTTP until the agent advertises it", async () => {
  const dir = await realpath(await mkdtemp(path.join(tmpdir(), "lilac-mcp-session-")));
  const mcpFile = path.join(dir, "sent.json");
  const servers = [
    { name: "fetch", command: "true", args: [], env: [] },
    { type: "http" as const, name: "notion", url: "https://mcp.notion.com/mcp", headers: [] },
  ];
  const open = (http: boolean) =>
    startSession(
      {
        ...echoAgent,
        env: {
          ...echoAgent.env,
          LILAC_ECHO_MCP: mcpFile,
          ...(http ? { LILAC_ECHO_MCP_HTTP: "1" } : {}),
        },
      },
      {
        cwd: dir,
        mcpServers: servers,
        onUpdate() {},
        onPermission: async () => ({ outcome: "cancelled" }),
      },
    );
  try {
    const blocked = await open(false);
    blocked.close();
    assert.deepEqual(
      JSON.parse(await readFile(mcpFile, "utf8")).map((server: { name: string }) => server.name),
      ["fetch"],
    );
    const allowed = await open(true);
    allowed.close();
    assert.deepEqual(
      JSON.parse(await readFile(mcpFile, "utf8")).map((server: { name: string }) => server.name),
      ["fetch", "notion"],
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
