import { type ReactNode, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

/**
 * A small menu under a trigger button. The menu is portaled, because a pane clips its overflow. A click
 * elsewhere or Escape closes it. `children` gets a `close` function for items that end the interaction.
 */
export function Popover({
  label,
  trigger,
  children,
  className = "",
}: {
  /** Accessible name of the trigger. */
  label: string;
  trigger: ReactNode;
  children: (close: () => void) => ReactNode;
  className?: string;
}) {
  const [at, setAt] = useState<{ top: number; left: number } | null>(null);
  const anchor = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!at) return;
    const closeOutside = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!anchor.current?.contains(target) && !menu.current?.contains(target)) setAt(null);
    };
    const closeOnEscape = (event: KeyboardEvent) => event.key === "Escape" && setAt(null);
    window.addEventListener("pointerdown", closeOutside);
    window.addEventListener("keydown", closeOnEscape);
    return () => {
      window.removeEventListener("pointerdown", closeOutside);
      window.removeEventListener("keydown", closeOnEscape);
    };
  }, [at]);

  return (
    <>
      <button
        ref={anchor}
        type="button"
        className={`popover-trigger ${className}`}
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={at !== null}
        onClick={() => {
          const box = anchor.current?.getBoundingClientRect();
          // Left edges line up, but the menu never runs off the right of the window.
          if (box)
            setAt(at ? null : { top: box.bottom + 4, left: Math.min(box.left, window.innerWidth - 200) });
        }}
      >
        {trigger}
      </button>
      {at
        ? createPortal(
            <div
              className="header-menu is-fixed popover-menu"
              role="menu"
              style={{ ...at, right: "auto" }}
              ref={menu}
            >
              {children(() => setAt(null))}
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
