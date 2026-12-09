import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

// Every icon-only button needs an `aria-label`: it is what screen readers say, and what the app's one
// tooltip (`IconTips`) shows on hover. This scans the JSX, so a new icon button cannot skip it.

const ROOTS = [import.meta.dirname, path.join(import.meta.dirname, "../../packages/artefact-viewer/src")];

const sources = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === "node_modules" ? [] : sources(file);
    return entry.name.endsWith(".tsx") && !entry.name.includes(".test.") ? [file] : [];
  });

/** Where a JSX tag that opens at `start` ends: past its `>`, skipping `{…}` expressions and quoted strings. */
function tagEnd(text: string, start: number) {
  let depth = 0;
  let quote = "";
  for (let i = start; i < text.length; i++) {
    const char = text[i];
    if (quote) {
      if (char === quote && text[i - 1] !== "\\") quote = "";
    } else if (char === '"' || char === "'" || char === "`") quote = char;
    else if (char === "{") depth++;
    else if (char === "}") depth--;
    else if (char === ">" && depth === 0) return i + 1;
  }
  return text.length;
}

/** Each `<button>` in a file: its opening tag and what it holds, with the line it starts on. */
export function buttonsIn(text: string) {
  const found: { line: number; tag: string; children: string }[] = [];
  for (const match of text.matchAll(/<button\b/g)) {
    const start = match.index ?? 0;
    const end = tagEnd(text, start);
    const tag = text.slice(start, end);
    const close = tag.endsWith("/>") ? end : text.indexOf("</button>", end);
    found.push({
      line: text.slice(0, start).split("\n").length,
      tag,
      children: tag.endsWith("/>") ? "" : text.slice(end, close),
    });
  }
  return found;
}

/** A button's content with every JSX tag taken out (their attributes too), keeping what sits between them. */
function stripTags(text: string) {
  let out = "";
  for (let i = 0; i < text.length; ) {
    if (text[i] === "<" && /[A-Za-z/>]/.test(text[i + 1] ?? "")) {
      // A component other than an icon may render text of its own (`<CodeLines />`).
      const name = /^<([A-Za-z][\w.]*)/.exec(text.slice(i))?.[1] ?? "";
      if (/^[A-Z]/.test(name) && !/Icon$/.test(name)) out += "text";
      i = tagEnd(text, i);
    } else out += text[i++];
  }
  return out;
}

/**
 * A button is icon-only when, with tags and comments gone, nothing is left but expressions that only
 * pick between elements (`{open ? <A /> : <B />}`, `{busy && <Spinner />}`).
 */
export function isIconOnly(children: string) {
  const rest = stripTags(children.replace(/\{\/\*[\s\S]*?\*\/\}/g, "")).replace(/\bnull\b/g, "");
  const leftover = rest.replace(/\{[^{}]*\}/g, (expression) =>
    /^\{[^"'`]*(\?|&&)[\s:]*\}$/.test(expression) ? "" : "text",
  );
  return leftover.trim() === "";
}

const labelled = (tag: string) => /\baria-label(ledby)?=|\{\.\.\./.test(tag);
const iconButtons = () =>
  ROOTS.flatMap(sources).flatMap((file) =>
    buttonsIn(readFileSync(file, "utf8"))
      .filter(({ children }) => isIconOnly(children))
      .map((button) => ({
        ...button,
        at: `${path.relative(path.join(import.meta.dirname, "../.."), file)}:${button.line}`,
      })),
  );

test("every icon-only button has an aria-label", () => {
  const missing = iconButtons()
    .filter(({ tag }) => !labelled(tag))
    .map(({ at }) => at);
  assert.deepEqual(missing, [], `icon-only buttons without aria-label:\n${missing.join("\n")}`);
});

test("icon-only buttons skip the native title, so only one tooltip shows", () => {
  const doubled = iconButtons()
    .filter(({ tag }) => /\btitle=/.test(tag))
    .map(({ at }) => at);
  assert.deepEqual(
    doubled,
    [],
    `icon-only buttons with a title (use aria-label alone):\n${doubled.join("\n")}`,
  );
});

test("the scan tells icon-only buttons from ones with text", () => {
  assert.equal(isIconOnly(`<Icon name="close" size={10} />`), true);
  assert.equal(isIconOnly(`<svg width="14"><path d="M4 4" /></svg>`), true);
  assert.equal(isIconOnly(`{open ? <Icon name="a" /> : <Icon name="b" />}`), true);
  assert.equal(isIconOnly(`See artefact`), false);
  assert.equal(isIconOnly(`<Icon name="file" />{label}`), false);
  assert.equal(isIconOnly(`<span className="row">{entry.title}</span>`), false);
  assert.equal(isIconOnly(`{busy && <svg />}`), true);
  assert.equal(isIconOnly(`<CodeLines lines={lines} />`), false);
  assert.deepEqual(
    buttonsIn(`<button type="button" onClick={() => go(a > b)}>\n  <Icon name="x" />\n</button>`).map(
      ({ tag }) => tag,
    ),
    [`<button type="button" onClick={() => go(a > b)}>`],
  );
});
