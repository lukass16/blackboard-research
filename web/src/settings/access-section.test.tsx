import assert from "node:assert/strict";
import { test } from "node:test";
import { isValidElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AccessControl } from "./AccessSection";
import { DEFAULT_PREFS } from "./prefs";
import { SettingsWindow } from "./SettingsWindow";

test("settings shows the project as the default place agents can read", () => {
  const html = renderToStaticMarkup(
    <SettingsWindow prefs={DEFAULT_PREFS} onPrefs={() => {}} onShowGuide={() => {}} onClose={() => {}} />,
  );
  assert.match(html, /Access/);
  assert.match(html, /class="active">Project/);
  assert.match(html, />Folders/);
  assert.match(html, />Computer/);
  assert.match(html, /This project/);
  assert.equal(html.includes("Choose"), false);
});

test("folders can be removed, and the project row cannot", () => {
  let removed: string | undefined;
  let scope: string | undefined;
  let picked = false;
  const control = (
    <AccessControl
      project="/work/lilac"
      scope="folders"
      dirs={["/data/notes"]}
      onScope={(next) => {
        scope = next;
      }}
      onAdd={() => {}}
      onRemove={(dir) => {
        removed = dir;
      }}
      onPick={() => {
        picked = true;
      }}
    />
  );
  const html = renderToStaticMarkup(control);
  assert.match(html, /\/work\/lilac/);
  assert.match(html, /\/data\/notes/);
  assert.equal(html.includes("Remove /work/lilac"), false);
  assert.match(html, /Remove \/data\/notes/);
  assert.match(html, />Choose/);
  clickText(control, "Remove");
  assert.equal(removed, "/data/notes");
  clickText(control, "Computer");
  assert.equal(scope, "machine");
  clickText(control, "Choose");
  assert.equal(picked, true);
});

function clickText(node: ReactNode, label: string) {
  if (Array.isArray(node)) {
    for (const child of node) clickText(child, label);
    return;
  }
  if (!isValidElement(node)) return;
  const props = node.props as { onClick?: () => void; children?: ReactNode; "aria-label"?: string };
  if (
    props.children === label ||
    props["aria-label"] === label ||
    props["aria-label"]?.startsWith(`${label} `)
  ) {
    props.onClick?.();
  }
  const type = node.type;
  const rendered =
    typeof type === "function" ? (type as (next: typeof props) => ReactNode)(props) : props.children;
  clickText(rendered, label);
}
