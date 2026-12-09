import assert from "node:assert/strict";
import { test } from "node:test";
import { isValidElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { SyncControl } from "./SyncSection";

const noop = () => {};

test("sync is off by default, and needs a sign-in to turn on", () => {
  const html = renderToStaticMarkup(
    <SyncControl status={{ state: "off", unsent: 0 }} signedIn={false} onToggle={noop} onDelete={noop} />,
  );
  assert.match(html, /Sync chat/);
  assert.match(html, /class="active"[^>]*>Off/);
  assert.match(html, /disabled=""[^>]*>On/);
  assert.match(html, /Sign in/);
  assert.equal(html.includes("Delete synced copy"), false);
});

test("a synced chat shows its state, and can delete the synced copy", () => {
  let deleted = false;
  const control = (
    <SyncControl
      status={{ state: "waiting", unsent: 3 }}
      signedIn
      onToggle={noop}
      onDelete={() => {
        deleted = true;
      }}
    />
  );
  const html = renderToStaticMarkup(control);
  assert.match(html, /sync-status warn/);
  assert.match(html, /3 waiting/);
  assert.match(html, /Delete synced copy/);
  clickText(control, "Delete synced copy");
  assert.equal(deleted, true);
});

test("the switch reports the side that was chosen", () => {
  const seen: boolean[] = [];
  const on = (
    <SyncControl
      status={{ state: "off", unsent: 0 }}
      signedIn
      onToggle={(v) => seen.push(v)}
      onDelete={noop}
    />
  );
  clickText(on, "On");
  const off = (
    <SyncControl
      status={{ state: "synced", unsent: 0 }}
      signedIn
      onToggle={(v) => seen.push(v)}
      onDelete={noop}
    />
  );
  clickText(off, "Off");
  assert.deepEqual(seen, [true, false]);
});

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

test("a synced chat offers the online environments to add", () => {
  const html = renderToStaticMarkup(
    <SyncControl
      status={{ state: "synced", unsent: 0 }}
      signedIn
      environments={[{ id: "cluster", name: "Cluster" }]}
      onToggle={noop}
      onDelete={noop}
    />,
  );
  assert.match(html, /Add environment/);
  const off = renderToStaticMarkup(
    <SyncControl
      status={{ state: "off", unsent: 0 }}
      signedIn
      environments={[{ id: "cluster", name: "Cluster" }]}
      onToggle={noop}
      onDelete={noop}
    />,
  );
  assert.equal(off.includes("Add environment"), false);
});
