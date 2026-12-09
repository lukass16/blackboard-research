import assert from "node:assert/strict";
import { test } from "node:test";
import { MCP_PRESETS, secretRef } from "@lilac/core/mcp-presets";
import type { McpServerInfo } from "@lilac/core/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { PlanLoginProvider } from "../plan-login";
import { McpForm } from "./McpForm";
import { McpSection } from "./McpSection";
import { authState, draftFromPreset, serverStatus } from "./mcp-drafts";
import { BRAND_LOGOS } from "./mcp-logos";
import { DEFAULT_PREFS } from "./prefs";
import { SettingsWindow } from "./SettingsWindow";

const notion: McpServerInfo = {
  name: "notion",
  scope: "project",
  enabled: true,
  transport: "http",
  args: [],
  env: {},
  headers: {},
  agents: ["Lead"],
  secrets: [],
  overridden: false,
  url: "https://mcp.notion.com/mcp",
};

const github: McpServerInfo = {
  name: "github",
  scope: "user",
  enabled: true,
  transport: "http",
  args: [],
  env: {},
  headers: { Authorization: `Bearer ${secretRef("GITHUB_MCP_TOKEN")}` },
  agents: [],
  secrets: [{ name: "GITHUB_MCP_TOKEN", source: null }],
  overridden: false,
  url: "https://api.githubcopilot.com/mcp/",
  note: "Not sent to Codex. That agent does not advertise SSE.",
};

test("a connected plugin shows its name, summary and status, with a labeled switch and visible actions", () => {
  const html = renderToStaticMarkup(
    <McpSection
      initial={{
        servers: [{ ...notion, agents: ["Theory"] }, github],
        agents: ["Theory"],
        presets: [...MCP_PRESETS],
      }}
    />,
  );
  assert.match(html, /<strong>Notion<\/strong>/);
  assert.match(html, /Your pages and databases/);
  assert.match(html, /Not tested yet/);
  assert.match(html, /Signed out/);
  assert.match(html, /Not sent to Codex/);
  assert.equal(html.match(/role="switch"/g)?.length, 2);
  assert.match(html, />Enabled</);
  // Test, Edit and Remove are visible. Sign in shows only for a plugin that signs in itself.
  assert.match(html, />Test</);
  assert.match(html, />Remove</);
  assert.equal(html.match(/>Sign in</g)?.length, 2);
  assert.equal(html.includes("More actions"), false);
  // Every agent gets every plugin: no per-agent chips, tool lists or pill row.
  for (const gone of ["Used by", "Gives agents", "agent-chip", "Sign in with", "Who can use it"]) {
    assert.equal(html.includes(gone), false, gone);
  }
  assert.equal(html.includes("sk-"), false);
});

test("the catalog offers every plugin with a logo, minus the ones already connected", () => {
  const html = renderToStaticMarkup(
    <McpSection initial={{ servers: [notion], agents: [], presets: [...MCP_PRESETS] }} />,
  );
  for (const preset of MCP_PRESETS) {
    if (preset.id !== "notion") assert.match(html, new RegExp(`>${preset.label}<`), preset.id);
  }
  assert.match(html, />Custom command</);
  assert.match(html, />Custom URL</);
  // Notion is connected, so it is a card and not also a catalog tile.
  assert.equal(html.match(/mcp-tile"/g)?.length, MCP_PRESETS.length - 1 + 2);
  // One logo per entry that has a brand, and every one of those has a path.
  for (const preset of MCP_PRESETS) {
    if (preset.group !== "basics") assert.ok(BRAND_LOGOS[preset.id]?.path, preset.id);
  }
});

test("an empty project says what to do next", () => {
  const html = renderToStaticMarkup(
    <McpSection initial={{ servers: [], agents: [], presets: [...MCP_PRESETS] }} />,
  );
  assert.match(html, /Nothing connected yet/);
});

test("status reads from a test result first, then from the setup", () => {
  assert.deepEqual(serverStatus(notion, { ok: true, tools: ["a", "b"], message: "" }), {
    tone: "ok",
    label: "Working · 2 tools",
  });
  assert.equal(serverStatus(notion, { ok: false, tools: [], message: "401" }).tone, "bad");
  assert.equal(authState(github, undefined), "out");
  assert.equal(authState({ ...github, secrets: [{ name: "X", source: "keys" }] }, undefined), "in");
  assert.equal(authState(notion, { ok: true, tools: [], message: "" }), "in");
  assert.equal(authState({ ...notion, transport: "stdio" }, undefined), null);
  assert.equal(serverStatus(notion, "checking").label, "Checking…");
});

test("the MCP section sits with Accounts and opens directly", () => {
  const html = renderToStaticMarkup(
    <PlanLoginProvider>
      <SettingsWindow
        prefs={DEFAULT_PREFS}
        section="mcp"
        onPrefs={() => {}}
        onShowGuide={() => {}}
        onClose={() => {}}
      />
    </PlanLoginProvider>,
  );
  assert.match(html, />MCP servers</);
  assert.match(html, /Open a project to add plugins/);
  assert.match(html, />Accounts</);
});

test("a catalog form is just logo, credential and Connect; custom keeps the technical fields", () => {
  const preset = MCP_PRESETS.find((entry) => entry.id === "huggingface");
  const github = MCP_PRESETS.find((entry) => entry.id === "github");
  assert.ok(preset && github);
  const form = (custom: boolean, withToken: boolean, p = preset) =>
    renderToStaticMarkup(
      <McpForm
        draft={draftFromPreset(p)}
        title={p.label}
        logoId={p.id}
        custom={custom}
        withToken={withToken}
        onChange={() => {}}
        onCancel={() => {}}
        onSave={() => {}}
      />,
    );
  const hf = form(false, false);
  for (const gone of ["Web address", "Connection", "Name", "Who can use it", "Where it applies", "Token"]) {
    assert.equal(hf.includes(gone), false, gone);
  }
  assert.match(hf, /You sign in the first time/);
  assert.match(hf, />Connect</);
  assert.match(form(false, true, github), /aria-label="Token"/);
  assert.match(form(true, true), /Web address/);
});
