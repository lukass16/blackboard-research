import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { Icon, type IconName } from "./Icon";

export type MenuPoint = { x: number; y: number };
/** One action, with a small icon before its label. */
export type MenuItem = { label: string; icon?: IconName; onSelect: () => void };

/** A right-click menu at the pointer. Choosing an item, a click elsewhere, or Escape closes it. */
export function ContextMenu({
  at,
  items,
  onClose,
}: {
  at: MenuPoint;
  items: MenuItem[];
  onClose: () => void;
}) {
  const menu = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const closeOutside = (event: PointerEvent) => {
      if (!menu.current?.contains(event.target as Node)) onClose();
    };
    const closeOnEscape = (event: KeyboardEvent) => event.key === "Escape" && onClose();
    window.addEventListener("pointerdown", closeOutside);
    window.addEventListener("keydown", closeOnEscape);
    return () => {
      window.removeEventListener("pointerdown", closeOutside);
      window.removeEventListener("keydown", closeOnEscape);
    };
  }, [onClose]);

  // Portaled: a pane clips overflow, which would cut the menu off at its edge.
  return createPortal(
    <div
      ref={menu}
      className="header-menu is-fixed context-menu"
      role="menu"
      style={{ top: at.y, left: at.x, right: "auto" }}
    >
      {items.map((item) => (
        <button
          key={item.label}
          type="button"
          role="menuitem"
          className="header-menu-item"
          onClick={() => {
            onClose();
            item.onSelect();
          }}
        >
          {item.icon ? <Icon name={item.icon} size={13} /> : null}
          {item.label}
        </button>
      ))}
    </div>,
    document.body,
  );
}
