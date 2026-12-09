import {
  type CSSProperties,
  cloneElement,
  type FocusEvent,
  isValidElement,
  type PointerEvent,
  type ReactElement,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";

type TipChild = {
  onPointerEnter?: (event: PointerEvent<HTMLElement>) => void;
  onPointerLeave?: (event: PointerEvent<HTMLElement>) => void;
  onFocus?: (event: FocusEvent<HTMLElement>) => void;
  onBlur?: (event: FocusEvent<HTMLElement>) => void;
};

const MAC = { mod: "⌘", shift: "⇧", alt: "⌥" };
const OTHER = { mod: "Ctrl", shift: "Shift", alt: "Alt" };
const TIP_GAP = 6;
/** Hover pause before the first tip; moving on to the next button while one is open shows it at once. */
const TIP_DELAY = 250;
const TIP_WARM = 400;

/**
 * "mod+shift+H" becomes "⌘⇧H" on macOS and "Ctrl+Shift+H" elsewhere.
 * `platform` is `darwin` or a navigator string. Omit it to read the desktop shell's `data-platform`,
 * or in a plain browser (no shell) the browser's own platform.
 */
export function shortcutText(chord: string, platform?: string): string {
  const host =
    platform ??
    (typeof document !== "undefined"
      ? document.documentElement.dataset.platform || navigator.platform || ""
      : "");
  const mac = host === "darwin" || /mac/i.test(host);
  const names = mac ? MAC : OTHER;
  const rendered = chord
    .split("+")
    .filter(Boolean)
    .map((part) => {
      const key = part.toLowerCase();
      if (key === "mod") return names.mod;
      if (key === "shift") return names.shift;
      if (key === "alt") return names.alt;
      return part.length === 1 ? part.toUpperCase() : part;
    });
  return mac ? rendered.join("") : rendered.join("+");
}

/** Fixed viewport coordinates for a portaled tooltip bubble. */
export function tipBubbleStyle(
  rect: DOMRect,
  place: "start" | "end",
  side: "above" | "below" = "below",
): CSSProperties {
  const top = side === "below" ? rect.bottom + TIP_GAP : rect.top - TIP_GAP;
  const left = place === "end" ? rect.right : rect.left;
  const transform =
    place === "end" && side === "above"
      ? "translate(-100%, -100%)"
      : place === "end"
        ? "translateX(-100%)"
        : side === "above"
          ? "translateY(-100%)"
          : undefined;
  return { position: "fixed", top, left, transform };
}

/**
 * The name of an icon button, shown after a short hover (at once on keyboard focus).
 * A native `title` waits about half a second and looks foreign, which feels broken on a toolbar.
 */
export function Tooltip({
  label,
  shortcut,
  place = "start",
  side = "below",
  wrap = false,
  children,
}: {
  label: string;
  shortcut?: string;
  /** `end` keeps a right-edge button's bubble inside the window. */
  place?: "start" | "end";
  /** `above` opens upward (composer chips sit on the bottom edge). */
  side?: "above" | "below";
  /** Allow a long label to wrap instead of one line. */
  wrap?: boolean;
  children: ReactElement<TipChild>;
}) {
  const [open, setOpen] = useState(false);
  const [bubbleStyle, setBubbleStyle] = useState<CSSProperties>();
  const anchorRef = useRef<HTMLSpanElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const id = useId();

  useLayoutEffect(() => {
    if (!open) return;
    const anchor = anchorRef.current;
    if (!anchor) return;
    const update = () => {
      const next = anchorRef.current;
      if (!next) return;
      setBubbleStyle(tipBubbleStyle(next.getBoundingClientRect(), place, side));
    };
    update();
    window.addEventListener("scroll", update, true);
    window.addEventListener("resize", update);
    return () => {
      window.removeEventListener("scroll", update, true);
      window.removeEventListener("resize", update);
    };
  }, [open, place, side]);

  const showBubble = (anchor: HTMLSpanElement | null) => {
    if (!anchor) return;
    setBubbleStyle(tipBubbleStyle(anchor.getBoundingClientRect(), place, side));
    setOpen(true);
  };

  if (!isValidElement(children)) return children;
  // The button keeps the events. A wrapper span with handlers is not a control.
  const button = cloneElement(children, {
    onPointerEnter: (event: PointerEvent<HTMLElement>) => {
      children.props.onPointerEnter?.(event);
      timer.current = setTimeout(() => showBubble(anchorRef.current), TIP_DELAY);
    },
    onPointerLeave: (event: PointerEvent<HTMLElement>) => {
      children.props.onPointerLeave?.(event);
      clearTimeout(timer.current);
      setOpen(false);
    },
    onFocus: (event: FocusEvent<HTMLElement>) => {
      children.props.onFocus?.(event);
      showBubble(anchorRef.current);
    },
    onBlur: (event: FocusEvent<HTMLElement>) => {
      children.props.onBlur?.(event);
      clearTimeout(timer.current);
      setOpen(false);
    },
  });

  const bubble =
    open && bubbleStyle && typeof document !== "undefined"
      ? createPortal(
          <span
            className={["tip-bubble", "tip-bubble-portal", wrap ? "tip-bubble-wrap" : ""]
              .filter(Boolean)
              .join(" ")}
            role="tooltip"
            id={id}
            style={bubbleStyle}
          >
            {label}
            {shortcut ? <kbd>{shortcut}</kbd> : null}
          </span>,
          document.body,
        )
      : null;

  return (
    <span ref={anchorRef} className={place === "end" ? "tip tip-end" : "tip"}>
      {button}
      {bubble}
    </span>
  );
}

/**
 * An icon-only control: a button whose `aria-label` is its only name (it shows no text, or a glyph like "A").
 * Buttons inside a `Tooltip` already have their own bubble.
 */
export function iconButtonOf(target: EventTarget | null): HTMLElement | undefined {
  if (!(target instanceof Element)) return undefined;
  const button = target.closest<HTMLElement>("button[aria-label], [role=button][aria-label]");
  // A button with `data-tip` draws its own bubble (the artefact viewer's bar), so it gets no second one.
  if (!button || button.closest(".tip") || button.hasAttribute("data-tip")) return undefined;
  return (button.textContent ?? "").trim().length <= 1 ? button : undefined;
}

/**
 * The one tooltip for every icon-only button in the app, mounted once at the root. It shows the button's
 * `aria-label` in the same bubble as `Tooltip`, with `data-shortcut` (a chord like "mod+K") as a key hint.
 */
export function IconTips() {
  const [tip, setTip] = useState<{ label: string; shortcut?: string; style: CSSProperties }>();

  useEffect(() => {
    let current: HTMLElement | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let visible = false;
    let shownAt = 0;
    const show = (button: HTMLElement) => {
      // A button whose menu is open needs no name over that menu.
      if (button.getAttribute("aria-expanded") === "true") return;
      const rect = button.getBoundingClientRect();
      // Keep the bubble inside the window near its right and bottom edges.
      const place = rect.left > window.innerWidth - 180 ? "end" : "start";
      const side = rect.bottom > window.innerHeight - 48 ? "above" : "below";
      const shortcut = button.dataset.shortcut;
      setTip({
        label: button.getAttribute("aria-label") ?? "",
        shortcut: shortcut ? shortcutText(shortcut) : undefined,
        style: tipBubbleStyle(rect, place, side),
      });
      visible = true;
    };
    const hide = () => {
      clearTimeout(timer);
      if (visible) shownAt = Date.now();
      visible = false;
      current = undefined;
      setTip(undefined);
    };
    const enter = (event: Event) => {
      const button = iconButtonOf(event.target);
      if (button === current) return;
      const warm = Date.now() - shownAt < TIP_WARM;
      hide();
      if (!button) return;
      current = button;
      if (warm) show(button);
      else timer = setTimeout(() => current === button && button.isConnected && show(button), TIP_DELAY);
    };
    const leave = (event: MouseEvent) => {
      if (!event.relatedTarget) hide();
    };
    document.addEventListener("pointerover", enter);
    document.addEventListener("focusin", enter);
    document.addEventListener("pointerout", leave);
    document.addEventListener("focusout", hide);
    // A click, scroll or key acts on the button; the tip would only be in the way.
    for (const name of ["pointerdown", "scroll", "keydown", "wheel"])
      document.addEventListener(name, hide, true);
    window.addEventListener("blur", hide);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("pointerover", enter);
      document.removeEventListener("focusin", enter);
      document.removeEventListener("pointerout", leave);
      document.removeEventListener("focusout", hide);
      for (const name of ["pointerdown", "scroll", "keydown", "wheel"])
        document.removeEventListener(name, hide, true);
      window.removeEventListener("blur", hide);
    };
  }, []);

  return tip
    ? createPortal(
        <span className="tip-bubble tip-bubble-portal" role="tooltip" style={tip.style}>
          {tip.label}
          {tip.shortcut ? <kbd>{tip.shortcut}</kbd> : null}
        </span>,
        document.body,
      )
    : null;
}
