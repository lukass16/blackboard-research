import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { AGENT_COLORS, type HarnessCatalog, type RosterMember } from "@lilac/core/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import type { Core } from "../core";
import { EditAgent } from "./EditAgent";

const claude: HarnessCatalog = {
  harness: "claude-code",
  label: "Claude Code",
  installed: true,
  efforts: ["low", "medium", "high", "xhigh", "max"],
  groups: [
    {
      provider: "anthropic",
      label: "Anthropic",
      models: [{ id: "claude-haiku-4-5", name: "Haiku", effort: true }],
    },
  ],
  readiness: [{ provider: "anthropic", ok: true, fixes: [] }],
};

const codex: HarnessCatalog = {
  harness: "codex",
  label: "Codex",
  installed: false,
  installWarning: "Codex is not installed.",
  efforts: ["low", "medium", "high", "xhigh"],
  groups: [
    { provider: "openai", label: "OpenAI", models: [{ id: "gpt-5.5", name: "GPT-5.5", effort: true }] },
  ],
  readiness: [
    {
      provider: "openai",
      ok: false,
      warning: "Codex needs a login or an API key.",
      fixes: [
        { kind: "login", harness: "codex" },
        { kind: "key", provider: "openai" },
      ],
    },
  ],
};

const opencode: HarnessCatalog = {
  harness: "opencode",
  label: "OpenCode",
  installed: true,
  efforts: ["low", "medium", "high"],
  groups: [
    {
      provider: "openrouter",
      label: "OpenRouter",
      models: [{ id: "qwen/qwen3-coder", name: "Qwen", effort: true }],
    },
  ],
  readiness: [
    {
      provider: "openrouter",
      ok: false,
      warning: "OpenRouter needs an API key.",
      fixes: [{ kind: "key", provider: "openrouter" }],
    },
  ],
};

const catalog = [claude, codex, opencode];

const lead: RosterMember = {
  name: "Lead",
  role: "Coordinator",
  harness: "claude-code",
  provider: "anthropic",
  model: "claude-haiku-4-5",
  color: "#e6e6e6",
  coordinator: true,
};

function roster(count: number): RosterMember[] {
  return Array.from({ length: count }, (_, index) =>
    index === 0
      ? lead
      : {
          name: `Worker${index}`,
          role: `Worker${index}`,
          harness: "codex" as const,
          color: AGENT_COLORS[index] ?? "#b0b0b0",
          coordinator: false,
        },
  );
}

test("each harness shows its models, and an unusable one asks before saving", () => {
  const claudeHtml = renderToStaticMarkup(
    <EditAgent
      mode="edit"
      member={lead}
      members={[lead]}
      catalog={catalog}
      onClose={() => {}}
      onSave={() => {}}
    />,
  );
  assert.match(claudeHtml, /aria-label="Edit agent"/);
  assert.match(claudeHtml, /Manage accounts/);
  assert.match(claudeHtml, /Claude Code/);
  assert.match(claudeHtml, /Haiku/);
  assert.match(claudeHtml, />Save</);
  assert.equal(claudeHtml.includes("Save anyway"), false);
  assert.equal(claudeHtml.includes(">Remove<"), false);

  const theory: RosterMember = {
    name: "Theory",
    role: "Theory",
    harness: "codex",
    provider: "openai",
    model: "gpt-5.5",
    color: "#8eb4d4",
    coordinator: false,
  };
  const codexHtml = renderToStaticMarkup(
    <EditAgent
      mode="edit"
      member={theory}
      members={[lead, theory]}
      catalog={catalog}
      onClose={() => {}}
      onSave={() => {}}
    />,
  );
  assert.match(codexHtml, /Codex is not installed/);
  assert.match(codexHtml, /Codex needs a login or an API key/);
  assert.match(codexHtml, />Log in</);
  assert.match(codexHtml, /GPT-5\.5/);
  assert.match(codexHtml, />Save anyway</);
  assert.match(codexHtml, />Remove</);

  const numerics: RosterMember = {
    name: "Numerics",
    role: "Numerics",
    harness: "opencode",
    provider: "openrouter",
    model: "qwen/qwen3-coder",
    effort: "low",
    color: "#9cbe9a",
    coordinator: false,
  };
  const openHtml = renderToStaticMarkup(
    <EditAgent
      mode="edit"
      member={numerics}
      members={[lead, numerics]}
      catalog={catalog}
      onClose={() => {}}
      onSave={() => {}}
    />,
  );
  assert.match(openHtml, /OpenRouter needs an API key/);
  assert.match(openHtml, /aria-label="openrouter key"/);
  assert.match(openHtml, />Qwen</);
  assert.match(openHtml, />low</);
  assert.match(openHtml, />Save anyway</);
});

test("create asks for a role, picks a free color, and recommends six without blocking", () => {
  const members = roster(6);
  const html = renderToStaticMarkup(
    <EditAgent mode="create" members={members} catalog={catalog} onClose={() => {}} onSave={() => {}} />,
  );
  assert.match(html, /aria-label="New agent"/);
  assert.match(html, /aria-label="Role"/);
  assert.match(html, /We recommend at most 6 agents per project/);
  assert.match(html, />Create</);
  assert.equal(html.includes(">Remove<"), false);
  // The free palette color starts selected.
  assert.match(html, new RegExp(`aria-label="Color ${AGENT_COLORS[6]}" aria-pressed="true"`));
});

test("the close button is a drawn cross the window drag region cannot swallow", () => {
  const html = renderToStaticMarkup(
    <EditAgent mode="create" members={[lead]} catalog={catalog} onClose={() => {}} onSave={() => {}} />,
  );
  assert.match(html, /<button type="button" class="settings-close" aria-label="Close"><svg/);
  // The pane toolbars under the modal drag the window; the backdrop must opt the modal out (macOS).
  const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../app.css"), "utf8");
  assert.match(css, /\.settings-backdrop \{[^}]*-webkit-app-region: no-drag;/);
  assert.match(css, /\.edit-bar \.settings-close \{[^}]*width: 30px;[^}]*height: 30px;/);
});

test("the title and Save stay outside the scrolling form", () => {
  const html = renderToStaticMarkup(
    <EditAgent
      mode="edit"
      member={lead}
      members={[lead]}
      catalog={catalog}
      onClose={() => {}}
      onSave={() => {}}
    />,
  );
  const form = html.indexOf('class="settings-body"');
  const footer = html.indexOf('class="edit-actions"');
  assert.ok(form > -1 && footer > form);
  assert.equal(html.slice(form, footer).includes(">Save<"), false);
  assert.match(html.slice(footer), />Save</);
  assert.match(html, /<header class="edit-bar">/);
  assert.match(html.slice(0, form), /Edit agent/);
});

test("traits and the profile sit in the modal when a core is connected", () => {
  const core = { call: async () => ({ traits: [], body: "", composed: "" }), on: () => () => {} } as Core;
  const props = {
    mode: "edit" as const,
    member: lead,
    members: [lead],
    catalog,
    onClose: () => {},
    onSave: () => {},
  };
  const withCore = renderToStaticMarkup(<EditAgent core={core} {...props} />);
  assert.match(withCore, /profile-section/);
  assert.match(withCore, /Succinct/);
  assert.equal(renderToStaticMarkup(<EditAgent {...props} />).includes("profile-section"), false);
});
