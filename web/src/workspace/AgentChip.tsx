import { themeColor } from "../theme-color";
import { useApp } from "./app-context";
import { agentStyle } from "./transcript-chrome";

/** An agent's name in its roster color. Clicking it talks to that agent. */
export function AgentChip({ agent }: { agent: string }) {
  const { roster, talkTo } = useApp();
  const color = roster.find((member) => member.name === agent)?.color;
  return (
    <button
      type="button"
      className="agent-chip"
      style={color ? agentStyle(themeColor(color)) : undefined}
      onClick={() => talkTo(agent)}
    >
      <span className="agent-chip-dot" aria-hidden="true" />
      {agent}
    </button>
  );
}
