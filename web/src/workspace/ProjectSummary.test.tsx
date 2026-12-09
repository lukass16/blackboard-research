import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { Core } from "../core";
import { AppContext, type AppData } from "./app-context";
import { ProjectSummary } from "./ProjectSummary";

test("the project summary is an editable reading block", () => {
  const core = {
    call: async () => ({ text: "" }),
    on: () => () => {},
  } as unknown as Core;
  const html = renderToStaticMarkup(
    <AppContext value={{ core, project: "/lab", experimental: false } as AppData}>
      <ProjectSummary />
    </AppContext>,
  );
  assert.match(html, /<h2>Summary<\/h2>/);
  assert.match(html, /class="project-summary-text"/);
  assert.match(html, /aria-label="Project summary"/);
  assert.match(html, /What this project is about/);
});
