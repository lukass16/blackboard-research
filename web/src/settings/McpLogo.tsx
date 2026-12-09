import { BRAND_LOGOS } from "./mcp-logos";

/** Plain line glyphs for entries that have no brand: local files, web fetch, and custom servers. */
const GLYPHS: Record<string, string> = {
  filesystem: "M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z",
  fetch:
    "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM3 12h18M12 3c2.5 2.5 3.5 5.5 3.5 9s-1 6.5-3.5 9c-2.5-2.5-3.5-5.5-3.5-9S9.5 5.5 12 3z",
  command: "M5 7l5 5-5 5M12 18h7",
  url: "M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1",
};

/** The plugin's mark in a quiet tile. Brand logos are filled, glyphs are stroked, both in the text color. */
export function McpLogo({ id, size = 36 }: { id: string; size?: number }) {
  const brand = BRAND_LOGOS[id];
  return (
    <span className="mcp-logo" style={{ width: size, height: size }} aria-hidden="true">
      {brand ? (
        <svg
          aria-hidden="true"
          viewBox={brand.viewBox}
          width={size * 0.55}
          height={size * 0.55}
          fill="currentColor"
        >
          <path d={brand.path} />
        </svg>
      ) : (
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          width={size * 0.55}
          height={size * 0.55}
          fill="none"
          stroke="currentColor"
          strokeWidth="1.7"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d={GLYPHS[id] ?? GLYPHS.command} />
        </svg>
      )}
    </span>
  );
}
