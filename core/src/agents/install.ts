/**
 * What the Install button runs in the project's terminal. A fixed list on purpose: the UI names a tool,
 * never a command, so nothing else can ride this call.
 */
export const INSTALL_COMMANDS: Record<string, string> = {
  claude: "curl -fsSL https://claude.ai/install.sh | bash",
  codex: "npm install -g @openai/codex",
  opencode: "curl -fsSL https://opencode.ai/install | bash",
};
