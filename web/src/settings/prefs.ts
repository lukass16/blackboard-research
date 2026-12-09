/**
 * UI preferences kept in the browser (not in the project): theme, the font notes are written in, the font for
 * reading content (artefacts, summaries, the Knowledge window),
 * how the channel is painted, whether unfinished views are shown (`experimental`),
 * and whether the welcome guide was dismissed.
 */
export type Prefs = {
  theme: "dark" | "light";
  /** Notes only. The channel stays on the UI sans. A saved "lora" choice reads as serif. */
  noteFont: "sans" | "serif";
  /** Text meant to be read as an artefact. Buttons, labels and inputs stay on the UI sans. */
  readingFont: "serif" | "sans";
  /** Chat cards: expand tool/action rows under each agent message by default. */
  showActionsDefault: boolean;
  experimental: boolean;
  /** The artefact viewer shows its annotation toolbar (text, draw, highlight, erase). */
  annotationBar: boolean;
  /** The window launcher also lists the rarer windows (`MORE_WINDOWS`, e.g. Changes). */
  allWindows: boolean;
  guideSeen: boolean;
  /** The first-run theme step was answered. */
  themeChosen: boolean;
};

const KEY = "lilac.prefs";
export const PREFS_EVENT = "lilac:prefs";
export const DEFAULT_PREFS: Prefs = {
  theme: "dark",
  noteFont: "sans",
  readingFont: "serif",
  showActionsDefault: false,
  experimental: false,
  annotationBar: false,
  allWindows: false,
  guideSeen: false,
  themeChosen: false,
};

// System faces only. The channel does not follow this; notes do.
export const NOTE_FONTS: Record<Prefs["noteFont"], { label: string; stack: string }> = {
  sans: { label: "Sans", stack: "var(--font-ui)" },
  serif: { label: "Serif", stack: 'Georgia, "Iowan Old Style", Palatino, "Times New Roman", serif' },
};

// Lora ships with the app (theme.css), so serif needs no network. Sans follows the UI face.
export const READING_FONTS: Record<Prefs["readingFont"], { label: string; stack: string }> = {
  serif: { label: "Serif", stack: 'Lora, Georgia, "Iowan Old Style", Palatino, "Times New Roman", serif' },
  sans: { label: "Sans", stack: "var(--font-ui)" },
};

export function loadPrefs(): Prefs {
  try {
    const stored = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<Omit<Prefs, "noteFont">> & {
      noteFont?: string;
      readingFont?: string;
    };
    const { noteFont: savedFont, readingFont: savedReading, ...rest } = stored;
    // Older builds stored "lora". That face is gone, so the choice becomes the system serif.
    const noteFont = savedFont === "serif" || savedFont === "lora" ? "serif" : DEFAULT_PREFS.noteFont;
    const readingFont = savedReading === "sans" ? "sans" : DEFAULT_PREFS.readingFont;
    const showActionsDefault =
      typeof stored.showActionsDefault === "boolean"
        ? stored.showActionsDefault
        : DEFAULT_PREFS.showActionsDefault;
    // Anyone who already got past the welcome guide has a theme; they are not asked again.
    const themeChosen = stored.themeChosen ?? stored.guideSeen ?? DEFAULT_PREFS.themeChosen;
    return {
      ...DEFAULT_PREFS,
      ...rest,
      noteFont,
      readingFont,
      showActionsDefault,
      themeChosen,
    };
  } catch {
    return DEFAULT_PREFS;
  }
}

/** Put the prefs on the page: `theme.css` swaps its palette on `data-theme`, notes read `--font-note`, and reading content reads `--font-reading`. */
export function applyPrefs(prefs: Prefs) {
  const root = document.documentElement;
  root.dataset.theme = prefs.theme;
  root.style.setProperty("--font-note", NOTE_FONTS[prefs.noteFont].stack);
  root.style.setProperty("--font-reading", READING_FONTS[prefs.readingFont].stack);
}

export function savePrefs(prefs: Prefs) {
  localStorage.setItem(KEY, JSON.stringify(prefs));
  applyPrefs(prefs);
  // Lets mounted views that cannot read CSS variables (sandboxed frames) pick up the change.
  window.dispatchEvent(new Event(PREFS_EVENT));
}
