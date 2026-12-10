import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { TitleBar } from "../TitleBar";
import { PaneToggle } from "./PaneToggles";
import { LandingBack, ProjectsButton } from "./Sidebar";
import { WindowLauncher } from "./WindowLauncher";

test("the window launcher is one labelled button; its list opens on click", () => {
  const html = renderToStaticMarkup(
    <WindowLauncher experimental={false} open={[]} onShow={() => {}} onClose={() => {}} />,
  );
  assert.match(html, />Open window</);
  assert.match(html, /aria-expanded="false"/);
  assert.equal(html.includes("Terminal"), false);
});

test("the pane toggles report which side is open and name their shortcuts", () => {
  const html = renderToStaticMarkup(
    <>
      <PaneToggle side="left" open onToggle={() => {}} />
      <PaneToggle side="right" open={false} onToggle={() => {}} />
    </>,
  );
  assert.match(html, /aria-label="Toggle left sidebar"/);
  assert.match(html, /aria-pressed="true"/);
  assert.match(html, /aria-label="Toggle right sidebar"/);
  assert.match(html, /aria-pressed="false"/);
  assert.match(html, /Control\+B/);
  assert.match(html, /Alt\+B/);
});

test("Back on the published app is a link to the landing page", () => {
  const html = renderToStaticMarkup(<LandingBack />);
  assert.match(html, /href="\/"/);
  assert.match(html, />Back</);
  assert.match(html, /projects-home/);
});

test("the Agents header leads with a visible Projects control", () => {
  const html = renderToStaticMarkup(<ProjectsButton onProjects={() => {}} shortcut="Ctrl+Shift+H" />);
  assert.match(html, /projects-home/);
  assert.match(html, />Projects</);
  assert.equal(html.includes("project-switch"), false);
});

test("the titlebar logo and project name are the Projects button when a home action exists", () => {
  const html = renderToStaticMarkup(
    <TitleBar name="welcome" onProjects={() => {}} projectsShortcut="Ctrl+Shift+H" />,
  );
  assert.match(html, /titlebar-home/);
  assert.match(html, /welcome/);
  assert.match(html, /aria-label="Projects"/);

  const browser = renderToStaticMarkup(<TitleBar name="welcome" />);
  assert.equal(browser.includes("titlebar-home"), false);
  assert.match(browser, /titlebar-name/);
});
