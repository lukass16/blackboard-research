import type { Prefs } from "../settings/prefs";

/** A tiny workspace: gutter, a narrow sidebar, the channel, and a side pane, all on the theme's own surfaces. */
function Preview() {
  return (
    <span className="theme-preview" aria-hidden="true">
      <span className="theme-preview-side" />
      <span className="theme-preview-main">
        <i className="theme-preview-line" />
        <i className="theme-preview-line short" />
        <i className="theme-preview-bubble" />
      </span>
      <span className="theme-preview-pane" />
    </span>
  );
}

/** First-run step: two cards, Light and Dark. Picking one saves it (Settings can change it later). */
export function ThemeChoice({ onChoose }: { onChoose: (theme: Prefs["theme"]) => void }) {
  return (
    <div className="guide-backdrop">
      <div className="theme-choice" role="dialog" aria-modal="true" aria-label="Choose a theme">
        <h2>Choose your look</h2>
        <div className="theme-cards">
          {(["light", "dark"] as const).map((theme) => (
            <button
              key={theme}
              type="button"
              className="theme-card"
              data-theme-card={theme}
              onClick={() => onChoose(theme)}
            >
              <Preview />
              <span className="theme-card-label">{theme === "light" ? "Light" : "Dark"}</span>
            </button>
          ))}
        </div>
        <p className="theme-note">You can change this later in Settings.</p>
      </div>
    </div>
  );
}
