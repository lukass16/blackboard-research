import { createContext, useContext, useSyncExternalStore } from "react";

// Whether the annotation bar is out. It is one shared, remembered choice, so a host can put the toggle in
// its own header row (taking no extra height) while the viewer reads the same value. Off until asked for.
const KEY = "lilac.annotation-bar";
const listeners = new Set<() => void>();

const read = () => {
  try {
    return localStorage.getItem(KEY) === "open";
  } catch {
    return false;
  }
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

type BarState = readonly [open: boolean, setOpen: (open: boolean) => void];

/** A host that keeps the choice itself (e.g. in its settings) provides it here; otherwise the viewer remembers it. */
export const AnnotationBarContext = createContext<BarState | undefined>(undefined);

export function useAnnotationBar(): BarState {
  const hosted = useContext(AnnotationBarContext);
  const open = useSyncExternalStore(subscribe, read, () => false);
  const setOpen = (next: boolean) => {
    try {
      localStorage.setItem(KEY, next ? "open" : "closed");
    } catch {}
    for (const listener of listeners) listener();
  };
  return hosted ?? ([open, setOpen] as const);
}

/** A small pen button that folds or brings back the bar. Style it with `className`; it has no chrome of its own. */
export function AnnotationBarToggle({ className }: { className?: string }) {
  const [open, setOpen] = useAnnotationBar();
  const label = open ? "Hide annotation tools" : "Show annotation tools";
  return (
    <button
      type="button"
      className={className}
      aria-label={label}
      aria-pressed={open}
      onClick={() => setOpen(!open)}
    >
      <svg
        width="14"
        height="14"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M4 20l4-1 11-11-3-3L5 16zM14 7l3 3" />
      </svg>
    </button>
  );
}
