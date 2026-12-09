import type { ReactNode } from "react";
import { Logo } from "./home/Logo";
import { Tooltip } from "./shell/Tooltip";
import { themeColor } from "./theme-color";

/**
 * The window's top strip. It drags the window; the OS draws the window buttons over its edge.
 * On the desktop, the logo and project name are one button back to the project list.
 */
export function TitleBar({
  name,
  color,
  onProjects,
  projectsShortcut,
  children,
}: {
  name?: string;
  color?: string;
  onProjects?: () => void;
  projectsShortcut?: string;
  children?: ReactNode;
}) {
  const mark = (
    <>
      <Logo size={16} wordmark />
      {name ? (
        <>
          {color ? <span className="dot" style={{ background: themeColor(color) }} /> : null}
          <span className="titlebar-project">{name}</span>
        </>
      ) : null}
    </>
  );

  const home = onProjects ? (
    <Tooltip label="Projects" shortcut={projectsShortcut}>
      <button
        type="button"
        className="titlebar-home"
        aria-label="Projects"
        aria-keyshortcuts="Control+Shift+H Meta+Shift+H"
        onClick={onProjects}
      >
        {mark}
      </button>
    </Tooltip>
  ) : name ? (
    <span className="titlebar-name">{mark}</span>
  ) : null;

  return (
    <header className="titlebar">
      <div className="titlebar-inner">
        {home}
        {children}
      </div>
    </header>
  );
}
