import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { themeColor } from "./theme-color";

/**
 * WCAG contrast for the two theme profiles. Parses `theme.css` and fails when a
 * token pair drops under 4.5:1 (text) or 3:1 (borders and icons).
 */

const TEXT = 4.5;
const UI = 3;

type RGB = { r: number; g: number; b: number; a: number };

const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "theme.css"), "utf8");

function sliceBlock(source: string, header: string): string {
  const at = source.indexOf(header);
  if (at < 0) throw new Error(`missing ${header}`);
  const open = source.indexOf("{", at);
  let depth = 0;
  for (let i = open; i < source.length; i++) {
    if (source[i] === "{") depth++;
    else if (source[i] === "}") {
      depth--;
      if (depth === 0) return source.slice(open + 1, i);
    }
  }
  throw new Error(`unclosed ${header}`);
}

function declarations(block: string): Map<string, string> {
  const tokens = new Map<string, string>();
  for (const match of block.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) {
    tokens.set(match[1], match[2].trim());
  }
  return tokens;
}

function parseColor(raw: string): RGB {
  const hex = raw.match(/^#([0-9a-f]{6})$/i);
  if (hex) {
    const n = Number.parseInt(hex[1], 16);
    return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255, a: 1 };
  }
  const rgba = raw.match(/^rgba\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*\)$/i);
  if (rgba) return { r: Number(rgba[1]), g: Number(rgba[2]), b: Number(rgba[3]), a: Number(rgba[4]) };
  throw new Error(`not a color: ${raw}`);
}

function color(tokens: Map<string, string>, name: string, seen = new Set<string>()): RGB {
  const raw = tokens.get(name);
  if (!raw) throw new Error(`missing ${name}`);
  const alias = raw.match(/^var\((--[\w-]+)\)$/);
  if (!alias) return parseColor(raw);
  if (seen.has(name)) throw new Error(`cycle at ${name}`);
  seen.add(name);
  return color(tokens, alias[1], seen);
}

/** sRGB source-over. `amount` is how much of `fg` shows on an opaque `bg`. */
function mix(fg: RGB, bg: RGB, amount: number): RGB {
  const a = fg.a * amount;
  return {
    r: fg.r * a + bg.r * (1 - a),
    g: fg.g * a + bg.g * (1 - a),
    b: fg.b * a + bg.b * (1 - a),
    a: 1,
  };
}

function channel(c: number): number {
  const s = c / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

function luminance(rgb: RGB): number {
  return 0.2126 * channel(rgb.r) + 0.7152 * channel(rgb.g) + 0.0722 * channel(rgb.b);
}

function contrast(fg: RGB, bg: RGB): number {
  const top = fg.a < 1 ? mix(fg, bg, 1) : fg;
  const a = luminance(top);
  const b = luminance(bg);
  const [hi, lo] = a >= b ? [a, b] : [b, a];
  return (hi + 0.05) / (lo + 0.05);
}

const dark = declarations(sliceBlock(css, ":root {"));
const light = new Map(dark);
for (const [name, value] of declarations(sliceBlock(css, ':root[data-theme="light"]')))
  light.set(name, value);

const themes = [
  { name: "dark", tokens: dark },
  { name: "light", tokens: light },
] as const;

const textTokens = ["--text", "--text-2", "--muted", "--faint"] as const;
const surfaces = [
  "--canvas",
  "--sidebar",
  "--chat",
  "--pane",
  "--raised",
  "--bubble",
  "--hover",
  "--selected",
] as const;
// Quiet text is not painted on the selected fill. Everything else is.
const textSurfaces: Record<(typeof textTokens)[number], readonly string[]> = {
  "--text": surfaces,
  "--text-2": ["--sidebar", "--pane", "--chat", "--raised", "--hover", "--selected"],
  "--muted": ["--canvas", "--sidebar", "--chat", "--pane", "--raised", "--bubble", "--hover", "--selected"],
  "--faint": ["--canvas", "--sidebar", "--chat", "--pane", "--raised", "--hover"],
};
const borderSurfaces = ["--canvas", "--sidebar", "--chat", "--pane", "--raised", "--bubble"] as const;
const inks = [
  "--accent",
  "--amber",
  "--rose",
  "--sage",
  "--blue",
  "--agent-neutral",
  "--agent-sky",
  "--agent-leaf",
  "--agent-clay",
  "--agent-lilac",
  "--project-clay",
  "--project-gold",
  "--project-leaf",
  "--project-teal",
  "--project-iris",
  "--project-mauve",
  "--mode-ask",
  "--mode-plan",
  "--mode-agent",
  "--goal",
  "--question",
  "--status-active",
  "--status-complete",
  "--proposal",
] as const;
const inkSurfaces = ["--canvas", "--sidebar", "--chat", "--pane", "--raised"] as const;

test("black on white is 21:1", () => {
  const ratio = contrast(parseColor("#000000"), parseColor("#ffffff"));
  assert.ok(Math.abs(ratio - 21) < 0.05, String(ratio));
});

test("theme profiles clear WCAG AA", () => {
  const failures: string[] = [];
  const check = (theme: string, label: string, fg: RGB, bg: RGB, min: number) => {
    const ratio = contrast(fg, bg);
    if (ratio < min) failures.push(`${theme} ${label}: ${ratio.toFixed(2)} < ${min}`);
  };

  for (const theme of themes) {
    const get = (name: string) => color(theme.tokens, name);
    for (const token of textTokens) {
      for (const surface of textSurfaces[token])
        check(theme.name, `${token} on ${surface}`, get(token), get(surface), TEXT);
    }
    for (const surface of borderSurfaces) {
      check(theme.name, `--border on ${surface}`, get("--border"), get(surface), UI);
    }
    for (const ink of inks) {
      for (const surface of inkSurfaces)
        check(theme.name, `${ink} on ${surface}`, get(ink), get(surface), TEXT);
      // Icons and dots also sit on the hover fill.
      check(theme.name, `${ink} on --hover`, get(ink), get("--hover"), UI);
      // Agent card: roster ink on the neutral raised surface behind the prose.
      check(theme.name, `${ink} on agent card`, get(ink), get("--raised"), TEXT);
    }
    const syntax = [
      "--syn-keyword",
      "--syn-string",
      "--syn-number",
      "--syn-comment",
      "--syn-function",
    ] as const;
    for (const surface of ["--pane", "--chat", "--raised", "--bubble"] as const) {
      const codeBg = mix(get("--code"), get(surface), 1);
      const calloutBg = mix(get("--callout"), get(surface), 1);
      check(theme.name, `--text on code/${surface}`, get("--text"), codeBg, TEXT);
      check(theme.name, `--muted on code/${surface}`, get("--muted"), codeBg, TEXT);
      check(theme.name, `--muted on callout/${surface}`, get("--muted"), calloutBg, TEXT);
      // Syntax sits on the code wash in chat and on the plain pane in the file viewer.
      for (const token of syntax) {
        check(theme.name, `${token} on code/${surface}`, get(token), codeBg, TEXT);
        check(theme.name, `${token} on ${surface}`, get(token), get(surface), TEXT);
      }
    }
    // Chat agent cards: prose and cross-agent chips on the same neutral raised surface.
    const roster = [
      "--agent-neutral",
      "--agent-sky",
      "--agent-leaf",
      "--agent-clay",
      "--agent-lilac",
      "--accent",
      "--blue",
      "--sage",
      "--amber",
    ] as const;
    const card = get("--raised");
    check(theme.name, "--text on agent card", get("--text"), card, TEXT);
    check(theme.name, "--text-2 on agent card", get("--text-2"), card, TEXT);
    check(theme.name, "--muted on agent card", get("--muted"), card, TEXT);
    check(theme.name, "--border on agent card", get("--border"), card, UI);
    for (const ink of roster) check(theme.name, `${ink} on agent card`, get(ink), card, TEXT);
    const cardCode = mix(get("--code"), card, 1);
    check(theme.name, "--text on code/agent card", get("--text"), cardCode, TEXT);
    check(theme.name, "--muted on code/agent card", get("--muted"), cardCode, TEXT);
    const inlineCode = mix(get("--accent"), card, 0.14);
    check(theme.name, "--accent on inline code", get("--accent"), inlineCode, TEXT);
    // User bubble, and the approve button (page color on the text fill).
    const bubbleCode = mix(get("--code"), get("--bubble"), 1);
    check(theme.name, "--text on code/--bubble", get("--text"), bubbleCode, TEXT);
    check(theme.name, "--muted on code/--bubble", get("--muted"), bubbleCode, TEXT);
    check(theme.name, "--bg on --text", get("--bg"), get("--text"), TEXT);
    // Selection and the active file row: text on a lilac wash.
    check(theme.name, "selection", get("--text"), mix(get("--accent-soft"), get("--pane"), 1), TEXT);
    check(theme.name, "active row", get("--text"), mix(get("--accent"), get("--sidebar"), 0.16), TEXT);
    // Toggle glyph on its soft fill.
    check(theme.name, "accent toggle", get("--accent"), mix(get("--accent-soft"), get("--sidebar"), 1), UI);
    for (const [fg, bg] of [
      ["--diff-add-text", "--diff-add"],
      ["--diff-del-text", "--diff-del"],
      ["--text", "--diff-add"],
      ["--text", "--diff-del"],
      ["--muted", "--diff-add"],
      ["--muted", "--diff-del"],
    ] as const) {
      check(theme.name, `${fg} on ${bg}`, get(fg), get(bg), TEXT);
    }
  }

  assert.deepEqual(failures, []);
});

test("palette hexes use the theme token for that hue", () => {
  assert.equal(themeColor("#e6e6e6"), "var(--agent-neutral)");
  assert.equal(themeColor("  #8EB4D4 "), "var(--agent-sky)");
  assert.equal(themeColor("#9cbe9a"), "var(--agent-leaf)");
  assert.equal(themeColor("#d4a58a"), "var(--agent-clay)");
  assert.equal(themeColor("#c4b0d4"), "var(--agent-lilac)");
  assert.equal(themeColor("#a89bcc"), "var(--accent)");
  assert.equal(themeColor("#7f9fcf"), "var(--blue)");
  assert.equal(themeColor("#8fb08f"), "var(--sage)");
  assert.equal(themeColor("#d1b27a"), "var(--amber)");
  assert.equal(themeColor("#c9897b"), "var(--project-clay)");
  assert.equal(themeColor("#c8a86b"), "var(--project-gold)");
  assert.equal(themeColor("#97b08f"), "var(--project-leaf)");
  assert.equal(themeColor("#82a8b0"), "var(--project-teal)");
  assert.equal(themeColor("#9a9bc4"), "var(--project-iris)");
  assert.equal(themeColor("#b895bd"), "var(--project-mauve)");
  assert.equal(themeColor("#112233"), "#112233");
  assert.equal(themeColor("var(--muted)"), "var(--muted)");
});
