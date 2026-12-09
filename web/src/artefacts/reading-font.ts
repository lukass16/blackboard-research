import { useEffect, useState, useSyncExternalStore } from "react";
import { DEFAULT_PREFS, loadPrefs, PREFS_EVENT, READING_FONTS } from "../settings/prefs";

const subscribe = (notify: () => void) => {
  window.addEventListener(PREFS_EVENT, notify);
  return () => window.removeEventListener(PREFS_EVENT, notify);
};
const readChoice = () => loadPrefs().readingFont;

/**
 * The reading font for artefact frames: follows the "Reading font" setting live. Lora goes in as inline
 * data, because a sandboxed frame cannot fetch the app's font file. It loads on demand, off the first paint.
 */
export function useReadingFont() {
  const choice = useSyncExternalStore(subscribe, readChoice, () => DEFAULT_PREFS.readingFont);
  const [fontFaces, setFontFaces] = useState<string>();
  useEffect(() => {
    void import("../theme/fonts/Lora-Variable.woff2?inline").then(({ default: url }) =>
      setFontFaces(
        `@font-face { font-family: "Lora"; src: url(${url}) format("woff2"); font-weight: 400 700; }`,
      ),
    );
  }, []);
  return choice === "serif"
    ? { font: READING_FONTS.serif.stack, fontFaces }
    : { font: "system-ui, -apple-system, sans-serif" };
}
