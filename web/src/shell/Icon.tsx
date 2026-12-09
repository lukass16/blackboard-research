// Outline icons in a 16px box (1.5px stroke, round caps). To add one, add a row of path strings.
const PATHS = {
  search: ["M7 12.5a5.5 5.5 0 1 0 0-11 5.5 5.5 0 0 0 0 11z", "M11 11l3.5 3.5"],
  terminal: ["M3 4.5l3.5 3.5L3 11.5", "M8.5 12H13"],
  diff: ["M8 3v6M5 6h6", "M5 12.5h6"],
  project: ["M3 3.5h10v9H3z", "M6 3.5V2.5h4v1", "M6 7h4M6 9.5h2.5"],
  agents: ["M5 4v4.5a2 2 0 0 0 2 2h3.5", "M9 8.5l1.8 2L9 12.5", "M5 3.2h.01"],
  knowledge: ["M4 8l8-3.5M4 8l8 3.5", "M4 8h.01M12 4.5h.01M12 11.5h.01"],
  runs: ["M5.5 3.5v9l7-4.5z"],
  research: ["M8 5.5C8 9 4.5 9 4.5 10.5M8 5.5C8 9 11.5 9 11.5 10.5", "M8 3.2h.01M4.5 12.3h.01M11.5 12.3h.01"],
  map: ["M2.5 4.5 6 3l4 1.5L13.5 3v8.5L10 13l-4-1.5-3.5 1.5z", "M6 3v8.5M10 4.5V13"],
  sources: ["M3.5 3h7a2 2 0 0 1 2 2v8h-7a2 2 0 0 1-2-2z", "M3.5 11a2 2 0 0 1 2-2h7"],
  question: [
    "M8 13.5a5.5 5.5 0 1 0 0-11 5.5 5.5 0 0 0 0 11z",
    "M6.5 6.5a1.5 1.5 0 1 1 2.2 1.3c-.5.3-.7.6-.7 1.2",
    "M8 11h.01",
  ],
  artefact: ["M3 2.5h10v11H3z", "M6.5 6 5 8l1.5 2", "M9.5 6 11 8l-1.5 2"],
  popout: [
    "M9.5 2.5h4v4",
    "M13.5 2.5 8 8",
    "M11.5 9.5v3.5a.5.5 0 0 1-.5.5H3a.5.5 0 0 1-.5-.5V5a.5.5 0 0 1 .5-.5h3.5",
  ],
  file: ["M4 2h5l3 3v8.5a.5.5 0 0 1-.5.5h-7a.5.5 0 0 1-.5-.5v-11a.5.5 0 0 1 .5-.5zM9 2v3h3"],
  attach: [
    "M14.3 7.4l-6.1 6.1a4 4 0 0 1-5.7-5.7l6.1-6.1a2.7 2.7 0 0 1 3.8 3.8l-6.1 6.1a1.3 1.3 0 0 1-1.9-1.9l5.7-5.6",
  ],
  close: ["M4 4l8 8M12 4l-8 8"],
  maximize: ["M9.5 2.5h4v4M13.5 2.5 9 7", "M6.5 13.5h-4v-4M2.5 13.5 7 9"],
  minimize: ["M4 12h8"],
  restore: ["M13.5 6.5h-4v-4M9.5 6.5l4-4", "M2.5 9.5h4v4M6.5 9.5l-4 4"],
  settings: [
    "M8 10.2a2.2 2.2 0 1 0 0-4.4 2.2 2.2 0 0 0 0 4.4zM8 1.8v1.6M8 12.6v1.6M1.8 8h1.6M12.6 8h1.6M3.6 3.6l1.1 1.1M11.3 11.3l1.1 1.1M3.6 12.4l1.1-1.1M11.3 4.7l1.1-1.1",
  ],
  eye: ["M1.5 8S4 3.5 8 3.5 14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8z", "M8 10a2 2 0 1 0 0-4 2 2 0 0 0 0 4z"],
  eyeOff: [
    "M1.5 8S4 3.5 8 3.5 14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8z",
    "M8 10a2 2 0 1 0 0-4 2 2 0 0 0 0 4z",
    "M2.5 13.5l11-11",
  ],
  check: ["M3.5 8.5l3 3 6-7"],
  thread: ["M3 3h10v7.5H8.2L5.5 13v-2.5H3z"],
  plus: ["M8 3.5v9M3.5 8h9"],
  edit: ["M10.5 2.8l2.7 2.7-7.2 7.2-3.2.5.5-3.2z", "M9 4.3l2.7 2.7"],
  history: ["M8 13.5a5.5 5.5 0 1 0 0-11 5.5 5.5 0 0 0 0 11z", "M8 5v3.2l2 1.3"],
  chevron: ["M6 4l4 4-4 4"],
  chevronLeft: ["M10 4 6 8l4 4"],
  chevronDown: ["M4 6l4 4 4-4"],
  viewGraph: ["M4 11.5l4-6 4 6", "M4 11.5h.01M8 5.5h.01M12 11.5h.01"],
  viewTimeline: ["M2.5 5h6M5.5 8h8M3.5 11h5"],
  viewTable: ["M2.5 3.5h11v9h-11z", "M2.5 7h11M6.5 3.5v9"],
  overflow: ["M8 3.2h.01", "M8 8h.01", "M8 12.8h.01"],
  shield: ["M8 1.7 13 3.7v4.2c0 3.3-2.1 5.5-5 6.5-2.9-1-5-3.2-5-6.5V3.7z"],
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 16 }: { name: IconName; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true">
      {PATHS[name].map((d) => (
        <path
          key={d}
          d={d}
          fill="none"
          stroke="currentColor"
          strokeWidth="1.4"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ))}
    </svg>
  );
}
