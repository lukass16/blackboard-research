import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { ThemeChoice } from "./ThemeChoice";

test("the first-run step offers a Light and a Dark card, each with a preview", () => {
  const html = renderToStaticMarkup(<ThemeChoice onChoose={() => {}} />);
  assert.match(html, /data-theme-card="light"/);
  assert.match(html, /data-theme-card="dark"/);
  assert.equal(html.match(/theme-preview"/g)?.length, 2);
  assert.match(html, /change this later in Settings/);
});
