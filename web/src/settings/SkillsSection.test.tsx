import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { SkillsSection } from "./SkillsSection";

test("the library lists each scope and the ways to add a skill", () => {
  const html = renderToStaticMarkup(
    <SkillsSection
      initial={[
        { name: "lilac-research", description: "How to record research.", source: "lilac", scope: "project" },
        { name: "lab-notes", description: "How to write notes.", source: "app", scope: "app" },
      ]}
    />,
  );
  assert.match(html, /class="skill-scope">project</);
  assert.match(html, /lilac-research/);
  assert.match(html, /class="skill-scope">app</);
  assert.match(html, /Save to app/);
  assert.match(html, /Save to project/);
  assert.match(html, /aria-label="Skill name"/);
  assert.match(html, /aria-label="Skill path"/);
  assert.match(html, /shared rules/);
});

test("skills need an open project", () => {
  const html = renderToStaticMarkup(<SkillsSection />);
  assert.match(html, /Open a project to see skills/);
});
