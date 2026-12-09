import assert from "node:assert/strict";
import { test } from "node:test";
import { shortcutText, tipBubbleStyle } from "./Tooltip.js";

test("shortcuts use the macOS symbols or Control words", () => {
  assert.equal(shortcutText("mod+J", "darwin"), "⌘J");
  assert.equal(shortcutText("mod+shift+H", "darwin"), "⌘⇧H");
  assert.equal(shortcutText("mod+J", "linux"), "Ctrl+J");
  assert.equal(shortcutText("mod+shift+H", "win32"), "Ctrl+Shift+H");
});

test("without the desktop shell, shortcuts follow the browser's platform", () => {
  const platform = (name: string) =>
    Object.defineProperty(globalThis, "navigator", { value: { platform: name }, configurable: true });
  Object.defineProperty(globalThis, "document", {
    value: { documentElement: { dataset: {} } },
    configurable: true,
  });
  try {
    platform("MacIntel");
    assert.equal(shortcutText("mod+J"), "⌘J");
    platform("Linux x86_64");
    assert.equal(shortcutText("mod+J"), "Ctrl+J");
  } finally {
    // @ts-expect-error: remove the stub so other tests see a server-like global
    delete globalThis.document;
  }
});

test("tip bubbles portal with fixed coordinates past overflow clips", () => {
  const rect = { top: 10, bottom: 30, left: 200, right: 222 } as DOMRect;
  assert.deepEqual(tipBubbleStyle(rect, "end", "below"), {
    position: "fixed",
    top: 36,
    left: 222,
    transform: "translateX(-100%)",
  });
  assert.deepEqual(tipBubbleStyle(rect, "start", "above"), {
    position: "fixed",
    top: 4,
    left: 200,
    transform: "translateY(-100%)",
  });
});
