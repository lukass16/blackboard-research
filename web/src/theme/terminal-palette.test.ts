import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { contrastRatio, parseHex, passesWcagAaNormal } from "./contrast.js";

const ANSI = ["black", "red", "green", "yellow", "blue", "magenta", "cyan", "white"] as const;

type Palette = { bg: string; fg: string; ansi: Record<string, string> };

function block(css: string, selector: string): string {
  const start = css.indexOf(selector);
  assert.ok(start >= 0, `missing ${selector}`);
  const brace = css.indexOf("{", start);
  let depth = 0;
  for (let i = brace; i < css.length; i++) {
    if (css[i] === "{") depth += 1;
    if (css[i] === "}") {
      depth -= 1;
      if (depth === 0) return css.slice(brace + 1, i);
    }
  }
  throw new Error(`unclosed block for ${selector}`);
}

function vars(section: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of section.split("\n")) {
    const match = /^\s*--([a-z0-9-]+):\s*([^;]+);/.exec(line);
    if (match) out[match[1]] = match[2].trim();
  }
  return out;
}

function resolve(value: string, table: Record<string, string>): string {
  const trimmed = value.trim();
  const varMatch = /^var\(--([a-z0-9-]+)\)$/.exec(trimmed);
  if (varMatch) {
    const next = table[varMatch[1]];
    assert.ok(next, `unknown var --${varMatch[1]}`);
    return resolve(next, table);
  }
  return trimmed;
}

function loadPalette(css: string, selector: string, base: Record<string, string>): Palette {
  const merged = { ...base, ...vars(block(css, selector)) };
  const bg = resolve(merged["terminal-bg"], merged);
  const fg = resolve(merged["terminal-fg"], merged);
  assert.match(bg, /^#[0-9a-f]{6}$/i);
  assert.match(fg, /^#[0-9a-f]{6}$/i);
  const ansi: Record<string, string> = {};
  for (const name of ANSI) {
    const normal = resolve(merged[`terminal-${name}`], merged);
    const bright = resolve(merged[`terminal-bright-${name}`], merged);
    assert.match(normal, /^#[0-9a-f]{6}$/i, `terminal-${name}`);
    assert.match(bright, /^#[0-9a-f]{6}$/i, `terminal-bright-${name}`);
    ansi[name] = normal;
    ansi[`bright-${name}`] = bright;
  }
  return { bg, fg, ansi };
}

const themeCss = readFileSync(path.join(import.meta.dirname, "../theme.css"), "utf8");
const darkBase = vars(block(themeCss, ":root"));
const lightBase = { ...darkBase, ...vars(block(themeCss, ':root[data-theme="light"]')) };

test("terminal ANSI meets WCAG AA on the pane background in dark and light", () => {
  const dark = loadPalette(themeCss, ":root", darkBase);
  const light = loadPalette(themeCss, ':root[data-theme="light"]', lightBase);
  for (const palette of [dark, light]) {
    assert.ok(passesWcagAaNormal(palette.fg, palette.bg), `fg on bg ${palette.bg}`);
    for (const [name, hex] of Object.entries(palette.ansi)) {
      assert.ok(
        passesWcagAaNormal(hex, palette.bg),
        `${name} ${hex} on ${palette.bg} (${contrastRatio(hex, palette.bg).toFixed(2)}:1)`,
      );
      parseHex(hex);
    }
  }
});
