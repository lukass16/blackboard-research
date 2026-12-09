/** Home hero sets `accent` for the full-color lilac pink mark. */
type LogoProps = { size?: number; accent?: boolean };

// Plain marks are a mask in the text color; the accent mark is the colored SVG. Both follow the theme (see `.logo` in app.css).
export function Logo({ size = 72, accent = false }: LogoProps) {
  return (
    <span
      role="img"
      aria-label="lilac"
      className={accent ? "logo logo-accent" : "logo"}
      style={{ width: size, height: size }}
    />
  );
}
