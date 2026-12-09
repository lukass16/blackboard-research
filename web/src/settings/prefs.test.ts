import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_PREFS, loadPrefs, NOTE_FONTS, READING_FONTS } from "./prefs.js";

test("without a browser store the defaults apply: dark, sans notes, simple UI, guide unseen", () => {
  assert.deepEqual(loadPrefs(), DEFAULT_PREFS);
  assert.deepEqual(DEFAULT_PREFS, {
    theme: "dark",
    noteFont: "sans",
    readingFont: "serif",
    showActionsDefault: false,
    experimental: false,
    annotationBar: false,
    allWindows: false,
    guideSeen: false,
    themeChosen: false,
  });
  assert.deepEqual(Object.keys(NOTE_FONTS), ["sans", "serif"]);
  assert.equal(NOTE_FONTS.sans.stack, "var(--font-ui)");
  // Reading content is Lora by default, with serif fallbacks; sans follows the UI face.
  assert.deepEqual(Object.keys(READING_FONTS), ["serif", "sans"]);
  assert.match(READING_FONTS.serif.stack, /^Lora, Georgia/);
  assert.equal(READING_FONTS.sans.stack, "var(--font-ui)");
});

test("a saved Lora choice becomes the system serif, and sans stays sans", () => {
  const previous = globalThis.localStorage;
  const store = new Map<string, string>();
  globalThis.localStorage = {
    getItem: (key) => store.get(key) ?? null,
    setItem: (key, value) => {
      store.set(key, value);
    },
    removeItem: (key) => {
      store.delete(key);
    },
    clear: () => store.clear(),
    key: () => null,
    length: 0,
  };
  try {
    localStorage.setItem("lilac.prefs", JSON.stringify({ noteFont: "lora", theme: "light" }));
    assert.equal(loadPrefs().noteFont, "serif");
    assert.equal(loadPrefs().theme, "light");
    assert.equal(loadPrefs().themeChosen, false);
    // Someone who already finished the guide is not asked to pick a theme.
    localStorage.setItem("lilac.prefs", JSON.stringify({ guideSeen: true }));
    assert.equal(loadPrefs().themeChosen, true);
    localStorage.setItem("lilac.prefs", JSON.stringify({ noteFont: "sans" }));
    assert.equal(loadPrefs().noteFont, "sans");
    // Reading font: serif unless sans was saved, and the choice survives a reload.
    assert.equal(loadPrefs().readingFont, "serif");
    localStorage.setItem("lilac.prefs", JSON.stringify({ readingFont: "sans" }));
    assert.equal(loadPrefs().readingFont, "sans");
    localStorage.setItem("lilac.prefs", JSON.stringify({ readingFont: "comic" }));
    assert.equal(loadPrefs().readingFont, "serif");
  } finally {
    globalThis.localStorage = previous;
  }
});
