import { AGENT_COLORS } from "@lilac/core/protocol";
import { type CSSProperties, type PointerEvent, useEffect, useRef, useState } from "react";
import { themeColor } from "../theme-color";
import { type Hsv, hexToHsv, hsvToHex, isHex } from "./color";

/**
 * The roster palette, plus a "+" swatch that floats a themed picker (color square, hue slider, hex field).
 * Built from app controls because the system color popup cannot follow the theme.
 */
export function ColorPicker({ value, onChange }: { value: string; onChange: (color: string) => void }) {
  const [hsv, setHsv] = useState<Hsv>(() => hexToHsv(isHex(value) ? value : "#9cbe9a"));
  const [hexText, setHexText] = useState(value);
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const custom = !AGENT_COLORS.some((color) => color === value.toLowerCase());

  // Clicking elsewhere or pressing Escape dismisses the floating picker.
  useEffect(() => {
    if (!open) return;
    const dismiss = (event: Event) => {
      if (
        event instanceof KeyboardEvent
          ? event.key === "Escape"
          : !root.current?.contains(event.target as Node)
      ) {
        setOpen(false);
      }
    };
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("keydown", dismiss);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("keydown", dismiss);
    };
  }, [open]);

  // Square, slider, and hex field all edit HSV, so a grey does not lose its hue mid-drag.
  const edit = (next: Hsv) => {
    setHsv(next);
    onChange(hsvToHex(next));
    setHexText(hsvToHex(next));
  };
  // Dragging the square sets saturation across and brightness up.
  const drag = (event: PointerEvent<HTMLDivElement>) => {
    if (event.type === "pointerdown") event.currentTarget.setPointerCapture(event.pointerId);
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
    const box = event.currentTarget.getBoundingClientRect();
    const clamp = (n: number) => Math.round(Math.max(0, Math.min(100, n * 100)));
    edit({
      ...hsv,
      s: clamp((event.clientX - box.left) / box.width),
      v: clamp(1 - (event.clientY - box.top) / box.height),
    });
  };

  return (
    <div className="color-picker" ref={root}>
      <fieldset className="color-swatches" aria-label="Color">
        {AGENT_COLORS.map((color) => (
          <button
            key={color}
            type="button"
            className="swatch"
            style={{ background: themeColor(color) }}
            aria-label={`Color ${color}`}
            aria-pressed={color === value.toLowerCase()}
            onClick={() => {
              onChange(color);
              setHexText(color);
              setHsv(hexToHsv(color));
              setOpen(false);
            }}
          />
        ))}
        <button
          type="button"
          className="swatch swatch-custom"
          style={custom ? { background: value } : undefined}
          aria-label="Custom color"
          aria-pressed={custom}
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        />
      </fieldset>
      {open ? (
        <div className="color-popover">
          <div
            className="color-square"
            role="slider"
            tabIndex={0}
            aria-label="Saturation and brightness"
            aria-valuenow={hsv.s}
            style={{ "--hue": `hsl(${hsv.h} 100% 50%)` } as CSSProperties}
            onPointerDown={drag}
            onPointerMove={drag}
          >
            <span className="color-handle" style={{ left: `${hsv.s}%`, top: `${100 - hsv.v}%` }} />
          </div>
          <input
            type="range"
            className="color-hue"
            aria-label="Hue"
            min={0}
            max={360}
            value={hsv.h}
            onChange={(event) => edit({ ...hsv, h: Number(event.target.value) })}
          />
          <input
            className="settings-input color-hex"
            aria-label="Hex color"
            spellCheck={false}
            value={hexText}
            onChange={(event) => {
              setHexText(event.target.value);
              if (!isHex(event.target.value)) return;
              onChange(event.target.value.toLowerCase());
              setHsv(hexToHsv(event.target.value));
            }}
          />
        </div>
      ) : null}
    </div>
  );
}
