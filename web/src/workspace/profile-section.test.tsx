import assert from "node:assert/strict";
import { test } from "node:test";
import { toggleTraits } from "@lilac/core/profiles";
import { renderToStaticMarkup } from "react-dom/server";
import { ProfileSection } from "./ProfileSection";

const chip = (html: string, label: string) =>
  html.match(new RegExp(`<button[^>]*>${label}</button>`))?.[0] ?? "";

test("a conflicting trait chip stays off, and a toggle updates which chips are pressed", () => {
  const blocked = renderToStaticMarkup(
    <ProfileSection
      traits={["succinct"]}
      body=""
      ste={false}
      onTraits={() => {}}
      onBody={() => {}}
      onSte={() => {}}
    />,
  );
  assert.match(chip(blocked, "Succinct"), /aria-pressed="true"/);
  assert.match(chip(blocked, "Thorough"), /aria-disabled="true"/);
  assert.match(chip(blocked, "Thorough"), /data-tip="Thorough conflicts with Succinct\."/);
  assert.match(chip(blocked, "Clear"), /data-tip="Plain sentences, one idea at a time\."/);
  assert.doesNotMatch(chip(blocked, "Clear"), /aria-disabled/);
  assert.match(blocked, /<summary>Custom<\/summary>/);
  assert.doesNotMatch(blocked, /<pre class="profile-composed">/);

  const turnedOn = toggleTraits(["succinct"], "clear");
  const after = renderToStaticMarkup(
    <ProfileSection
      traits={turnedOn}
      body="Use the lab names."
      ste={false}
      onTraits={() => {}}
      onBody={() => {}}
      onSte={() => {}}
    />,
  );
  assert.match(chip(after, "Clear"), /aria-pressed="true"/);
  assert.match(chip(after, "Succinct"), /aria-pressed="true"/);
  assert.match(after, />Use the lab names\.<\/textarea>/);

  const turnedOff = toggleTraits(turnedOn, "succinct");
  const off = renderToStaticMarkup(
    <ProfileSection
      traits={turnedOff}
      body="Use the lab names."
      ste={false}
      onTraits={() => {}}
      onBody={() => {}}
      onSte={() => {}}
    />,
  );
  assert.match(chip(off, "Succinct"), /aria-pressed="false"/);
  assert.match(chip(off, "Clear"), /aria-pressed="true"/);
});

test("assigned skills are removable chips, and the rest of the library stays in the picker", () => {
  const html = renderToStaticMarkup(
    <ProfileSection
      traits={[]}
      body=""
      onTraits={() => {}}
      onBody={() => {}}
      ste={false}
      onSte={() => {}}
      skills={[
        { name: "lab-notes", description: "Notes.", source: "local", scope: "project" },
        { name: "plot-guideline", description: "Plots.", source: "lilac", scope: "project" },
      ]}
      selected={["project/lab-notes"]}
      onSkills={() => {}}
    />,
  );
  assert.match(html, /aria-label="Remove lab-notes"/);
  assert.match(html, />\s*\+ Add skill\s*</);
  assert.equal(html.includes('type="checkbox"'), false);
  assert.equal(html.includes("plot-guideline"), false);
  assert.equal(html.includes('aria-label="Add skill"'), false);
});

test("the custom box says an edit applies on the next message", () => {
  const html = renderToStaticMarkup(
    <ProfileSection
      traits={["clear"]}
      body="Use the lab names."
      ste
      onTraits={() => {}}
      onBody={() => {}}
      onSte={() => {}}
    />,
  );
  assert.match(html, /placeholder="[^"]*Applies on the next message/);
  assert.match(chip(html, "STE"), /aria-pressed="true"/);
  assert.doesNotMatch(html, /<pre class="profile-composed">/);

  const off = renderToStaticMarkup(
    <ProfileSection traits={[]} body="" ste={false} onTraits={() => {}} onBody={() => {}} onSte={() => {}} />,
  );
  assert.match(chip(off, "STE"), /aria-pressed="false"/);
});
