import type { CSSProperties } from "react";

/** Addressee chip uses that member's roster token. */
export function toStyle(color: string | undefined): CSSProperties | undefined {
  if (!color) return;
  return { "--to-color": color } as CSSProperties;
}

/** The card, the rule, and the name all read this token. */
export function agentStyle(color: string): CSSProperties {
  return { "--agent-color": color } as CSSProperties;
}

/** A clock, when the message has a real timestamp. Preview fixtures with tiny numbers stay blank. */
export function TranscriptClock({ text, iso }: { text?: string; iso?: string }) {
  if (!text || !iso) return null;
  return (
    <time className="channel-time" dateTime={iso}>
      {text}
    </time>
  );
}
