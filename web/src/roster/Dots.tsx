import type { CSSProperties } from "react";
import { themeColor } from "../theme-color";

/** An agent's color as a dot. The only color a roster row carries besides the state chips. */
export function Dots({ agents }: { agents: { name: string; color: string | null }[] }) {
  return (
    <span className="roster-dots" aria-hidden="true">
      {agents.map((agent) => (
        <i
          key={agent.name}
          style={{ "--agent-color": themeColor(agent.color ?? "#ededef") } as CSSProperties}
        />
      ))}
    </span>
  );
}
