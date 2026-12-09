import assert from "node:assert/strict";
import { test } from "node:test";
import { isValidElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PermissionLevelSelect } from "../workspace/PermissionLevelMark";
import { PermissionLevelControl } from "./PermissionLevelField";

test("the composer permissions control names the level and explains each option", () => {
  let chosen: string | undefined;
  const quiet = (
    <PermissionLevelSelect
      level="default"
      onChoose={(level) => {
        chosen = level;
      }}
    />
  );
  const html = renderToStaticMarkup(quiet);
  assert.match(html, /Permissions:/);
  assert.match(html, /data-level="default"/);
  assert.match(html, /aria-label="Permissions"/);
  assert.match(html, /title="Default: agents ask before risky actions"/);
  assert.match(html, /title="Full access: agents run everything without asking"/);
  assert.match(html, />Default</);
  assert.match(html, />Full access</);
  assert.equal(html.includes("not in bypass"), false);
  changeValue(quiet, "full");
  assert.equal(chosen, "full");

  const stuck = renderToStaticMarkup(
    <PermissionLevelSelect level="full" bypass={false} onChoose={() => {}} />,
  );
  assert.match(stuck, /data-level="full"/);
  assert.match(stuck, /not in bypass/);
  assert.match(stuck, /has not switched to bypass/);
});

test("choosing Full access warns once and does not enable until that confirm", () => {
  let chosen: string | undefined;
  let enabled = false;
  const asking = (
    <PermissionLevelControl
      level="default"
      confirming={false}
      onChoose={(level) => {
        chosen = level;
      }}
      onEnable={() => {
        enabled = true;
      }}
      onCancel={() => {}}
    />
  );
  const before = renderToStaticMarkup(asking);
  assert.match(before, /Permission level/);
  assert.match(before, />Default</);
  assert.match(before, />Full access</);
  assert.equal(before.includes("Enable full access"), false);
  clickText(asking, "Full access");
  assert.equal(chosen, "full");
  assert.equal(enabled, false);

  let cancelled = false;
  const confirming = (
    <PermissionLevelControl
      level="default"
      confirming
      onChoose={() => {}}
      onEnable={() => {
        enabled = true;
      }}
      onCancel={() => {
        cancelled = true;
      }}
    />
  );
  const warning = renderToStaticMarkup(confirming);
  assert.match(warning, /without asking/);
  assert.match(warning, /Ask and Plan still cannot edit/);
  clickText(confirming, "Enable full access");
  assert.equal(enabled, true);
  clickText(confirming, "Cancel");
  assert.equal(cancelled, true);
});

test("Default applies immediately, with no warning", () => {
  let chosen: string | undefined;
  const control = (
    <PermissionLevelControl
      level="full"
      confirming={false}
      onChoose={(level) => {
        chosen = level;
      }}
      onEnable={() => {
        chosen = "enabled";
      }}
      onCancel={() => {}}
    />
  );
  assert.equal(renderToStaticMarkup(control).includes("Enable full access"), false);
  clickText(control, "Default");
  assert.equal(chosen, "default");
});

function changeValue(node: ReactNode, value: string) {
  if (Array.isArray(node)) {
    for (const child of node) changeValue(child, value);
    return;
  }
  if (!isValidElement(node)) return;
  const props = node.props as {
    onChange?: (event: { target: { value: string } }) => void;
    children?: ReactNode;
  };
  props.onChange?.({ target: { value } });
  const type = node.type;
  const rendered =
    typeof type === "function" ? (type as (next: typeof props) => ReactNode)(props) : props.children;
  changeValue(rendered, value);
}

function clickText(node: ReactNode, label: string) {
  if (Array.isArray(node)) {
    for (const child of node) clickText(child, label);
    return;
  }
  if (!isValidElement(node)) return;
  const props = node.props as { onClick?: () => void; children?: ReactNode };
  if (props.children === label) props.onClick?.();
  const type = node.type;
  const rendered =
    typeof type === "function" ? (type as (next: typeof props) => ReactNode)(props) : props.children;
  clickText(rendered, label);
}
