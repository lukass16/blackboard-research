import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { PlanLoginProvider } from "../plan-login";
import { DEFAULT_PREFS } from "./prefs";
import { SettingsWindow, settingsLinkFromSearch } from "./SettingsWindow";

test("general settings show the reading font, Serif by default", () => {
  const shown = renderToStaticMarkup(
    <SettingsWindow prefs={DEFAULT_PREFS} onPrefs={() => {}} onShowGuide={() => {}} onClose={() => {}} />,
  );
  assert.doesNotMatch(shown, /Channel style/);
  assert.match(shown, /Reading font/);
  assert.match(shown, /<button type="button" class="active">Serif/);
});

test("a settings link names a section, and permission focus is optional", () => {
  assert.deepEqual(settingsLinkFromSearch("?settings=accounts"), { section: "accounts" });
  assert.deepEqual(settingsLinkFromSearch("?settings=general&focus=permission"), {
    section: "general",
    focus: "permission",
  });
  assert.equal(settingsLinkFromSearch("?settings=agents"), null);
  assert.equal(settingsLinkFromSearch(""), null);
});

test("settings is General, Context, and Accounts, with permission on General", () => {
  const html = renderToStaticMarkup(
    <SettingsWindow prefs={DEFAULT_PREFS} onPrefs={() => {}} onShowGuide={() => {}} onClose={() => {}} />,
  );
  assert.match(html, />General</);
  assert.match(html, />Context</);
  assert.match(html, />Accounts</);
  assert.match(html, />MCP servers</);
  assert.match(html, />Skills</);
  assert.equal(html.includes(">Agents<"), false);
  assert.equal(html.includes("Models and keys"), false);
  assert.match(html, /Permission level/);
  assert.match(html, />Full access</);
  assert.match(html, /Save agent transcripts/);
  assert.equal(html.includes("lilac.toml"), false);
  assert.equal(html.includes("opencode acp"), false);
});

test("Accounts is sign-in and keys, and opens directly", () => {
  const html = renderToStaticMarkup(
    <PlanLoginProvider>
      <SettingsWindow
        prefs={DEFAULT_PREFS}
        section="accounts"
        onPrefs={() => {}}
        onShowGuide={() => {}}
        onClose={() => {}}
      />
    </PlanLoginProvider>,
  );
  assert.match(html, /Blackboard runs through OpenRouter/);
  assert.equal(html.includes("Claude"), false);
  assert.equal(html.includes("Codex"), false);
  assert.equal(html.includes("OpenCode"), false);
  assert.match(html, />Blackboard</);
  assert.equal(html.includes("Anthropic key"), false);
  assert.match(html, /OpenRouter key/);
  assert.match(html, />Refresh</);
  assert.equal(html.includes("Recommended models"), false);
  assert.equal(html.includes("provider"), false);
  assert.equal(html.includes("lilac.toml"), false);
});

test("the chat site hides the annotation toolbar and the extra window list", () => {
  const shown = renderToStaticMarkup(
    <SettingsWindow prefs={DEFAULT_PREFS} onPrefs={() => {}} onShowGuide={() => {}} onClose={() => {}} />,
  );
  assert.equal(shown.includes("Annotation toolbar"), false);
  assert.equal(shown.includes("Show all windows"), false);
});
