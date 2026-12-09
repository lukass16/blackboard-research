/**
 * Agents the picker offers. The built-in `echo` stand-in is for development, so it only shows
 * under Experimental; every agent declared in `lilac.toml` always shows.
 */
export const visibleAgents = (agents: string[], experimental: boolean) =>
  experimental ? agents : agents.filter((agent) => agent !== "echo");

/**
 * Picker order. OpenCode is the base agent.
 * Every other configured name stays in the order from the project file.
 */
export function orderAgents(agents: string[]): string[] {
  const rank = (name: string) => (name === "opencode" ? 0 : name === "claude" ? 1 : 2);
  return [...agents].sort((left, right) => rank(left) - rank(right));
}
