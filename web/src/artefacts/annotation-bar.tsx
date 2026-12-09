import { AnnotationBarContext } from "@lilac/artefact-viewer/react";
import { type ReactNode, useSyncExternalStore } from "react";
import { DEFAULT_PREFS, loadPrefs, PREFS_EVENT, savePrefs } from "../settings/prefs";

const subscribe = (notify: () => void) => {
  window.addEventListener(PREFS_EVENT, notify);
  return () => window.removeEventListener(PREFS_EVENT, notify);
};
const readOpen = () => loadPrefs().annotationBar;

/** The viewer's toolbar toggle and Settings share one remembered choice: the `annotationBar` pref (off by default). */
export function AnnotationBarPref({ children }: { children: ReactNode }) {
  const open = useSyncExternalStore(subscribe, readOpen, () => DEFAULT_PREFS.annotationBar);
  const setOpen = (next: boolean) => savePrefs({ ...loadPrefs(), annotationBar: next });
  return <AnnotationBarContext.Provider value={[open, setOpen]}>{children}</AnnotationBarContext.Provider>;
}
