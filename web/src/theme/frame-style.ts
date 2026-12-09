// What every sandboxed frame shares (HTML blocks in notes, artefacts): the lockdown policy, the app's
// fonts, and the theme tokens, so content an agent wrote looks like the rest of the app.

/** No network, except the app's own font files so the frame can set the app's type. */
export function frameCsp() {
  const origin = globalThis.location?.origin;
  const fonts = origin ? ` font-src ${origin};` : "";
  return `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:;${fonts}">`;
}

/** `@font-face` rules, with urls resolved against the app, so the frame can load the note font. */
export function fontFaces() {
  const faces: string[] = [];
  for (const sheet of document.styleSheets) {
    let rules: CSSRuleList;
    try {
      rules = sheet.cssRules;
    } catch {
      continue;
    }
    for (const rule of rules) {
      if (!(rule instanceof CSSFontFaceRule)) continue;
      const src = rule.style.getPropertyValue("src").replace(/url\((['"]?)(.*?)\1\)/g, (_, quote, url) => {
        const resolved = new URL(url, sheet.href ?? location.href).href;
        return `url(${quote}${resolved}${quote})`;
      });
      faces.push(rule.cssText.replace(/src:\s*[^;]+;/, `src: ${src};`));
    }
  }
  return faces.join("\n");
}

/** Theme tokens copied into the frame. Listed explicitly so we never depend on enumerating computed styles. */
const THEME_VARS = [
  "--bg",
  "--text",
  "--muted",
  "--border",
  "--code",
  "--callout",
  "--accent",
  "--float",
  "--font-ui",
  "--font-note",
  "--font-mono",
] as const;

/** `--bg: …; --text: …` with the app's current values. */
export function themeVars() {
  const root = getComputedStyle(document.documentElement);
  return THEME_VARS.map((name) => `${name}: ${root.getPropertyValue(name).trim() || "initial"};`).join(" ");
}
