/**
 * Ready-made MCP servers for Settings. The form copies one of these.
 * Tokens are `${NAME}` references. The value stays in the key store.
 */

/** A `${NAME}` reference. Built this way so the source is not a template literal. */
export function secretRef(name: string) {
  return "$" + "{" + name + "}";
}
export type McpPreset = {
  id: string;
  label: string;
  /** Plain one-line summary, shown in the catalog and on the connected card. */
  summary: string;
  /** Catalog section. */
  group: "work" | "research" | "basics";
  transport: "stdio" | "http" | "sse";
  url?: string;
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  headers?: Record<string, string>;
  /** Write-only key name. Absent when the harness signs in itself. */
  secretName?: string;
};

/**
 * Every endpoint or package below was checked to exist (Nov 2026). Hosted ones answer a plain
 * `initialize` with 401 (sign-in) or 200. Packages resolve on npm or PyPI.
 */
export const MCP_PRESETS: readonly McpPreset[] = [
  {
    id: "github",
    label: "GitHub",
    summary: "Code, issues and pull requests",
    group: "work",
    transport: "http",
    url: "https://api.githubcopilot.com/mcp/",
    headers: { Authorization: `Bearer ${secretRef("GITHUB_MCP_TOKEN")}` },
    secretName: "GITHUB_MCP_TOKEN",
  },
  {
    id: "notion",
    label: "Notion",
    summary: "Your pages and databases",
    group: "work",
    transport: "http",
    url: "https://mcp.notion.com/mcp",
  },
  {
    id: "linear",
    label: "Linear",
    summary: "Issues and projects",
    group: "work",
    transport: "http",
    url: "https://mcp.linear.app/mcp",
  },
  {
    id: "slack",
    label: "Slack",
    summary: "Messages and channels",
    group: "work",
    transport: "http",
    url: "https://mcp.slack.com/mcp",
  },
  {
    id: "google-drive",
    label: "Google Drive",
    summary: "Search and read your files",
    group: "work",
    transport: "stdio",
    command: "npx",
    args: ["-y", "@modelcontextprotocol/server-gdrive"],
  },
  {
    id: "huggingface",
    label: "Hugging Face",
    summary: "Models, datasets and papers",
    group: "research",
    transport: "http",
    url: "https://huggingface.co/mcp",
  },
  {
    id: "pangram",
    label: "Pangram",
    summary: "Detect AI-written text",
    group: "research",
    transport: "http",
    url: "https://www.pangram.com/mcp",
  },
  {
    id: "arxiv",
    label: "arXiv",
    summary: "Find and read preprints",
    group: "research",
    transport: "stdio",
    command: "uvx",
    args: ["arxiv-mcp-server"],
  },
  {
    id: "semantic-scholar",
    label: "Semantic Scholar",
    summary: "Papers and citations",
    group: "research",
    transport: "stdio",
    command: "npx",
    args: ["-y", "semantic-scholar-mcp"],
  },
  {
    id: "openalex",
    label: "OpenAlex",
    summary: "Open catalog of research",
    group: "research",
    transport: "stdio",
    command: "npx",
    args: ["-y", "openalex-mcp"],
  },
  {
    id: "zotero",
    label: "Zotero",
    summary: "Your reference library",
    group: "research",
    transport: "stdio",
    command: "uvx",
    args: ["zotero-mcp-server"],
    // Talks to the Zotero app on this computer, so no key is needed.
    env: { ZOTERO_LOCAL: "true" },
  },
  {
    id: "filesystem",
    label: "Filesystem",
    summary: "Read and write local files",
    group: "basics",
    transport: "stdio",
    command: "npx",
    args: ["-y", "@modelcontextprotocol/server-filesystem", "."],
  },
  {
    id: "fetch",
    label: "Fetch",
    summary: "Read any web page",
    group: "basics",
    transport: "stdio",
    command: "uvx",
    args: ["mcp-server-fetch"],
  },
];
