import type { ReactNode } from "react";
import { Icon, type IconName } from "./Icon";

/** What a window shows when it has nothing yet: a muted icon, a title, and a hint on how to fill it. */
export function Empty({ icon, title, hint }: { icon: IconName; title: string; hint?: ReactNode }) {
  return (
    <div className="empty">
      <Icon name={icon} size={24} />
      <p className="empty-title">{title}</p>
      {hint ? <p className="empty-hint">{hint}</p> : null}
    </div>
  );
}
