import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { chalkMarkUrl } from "./home/Logo";
import { Root } from "./Root";
import { applyPrefs, loadPrefs } from "./settings/prefs";
import { IconTips } from "./shell/Tooltip";
import "./theme.css";
import "katex/dist/katex.min.css";
import "./workspace/chat-markdown.css";
import "./app.css";
import "./shell/shell.css";
import "./roster/roster.css";
import "./workspace/windows.css";
import "./viewers/viewers.css";
import "./artefacts/artefacts.css";
import "./claims/claims.css";
import "./claims/full-graph.css";
import "./site/site.css";

// Theme and notes font are set before the first paint.
applyPrefs(loadPrefs());

const icon = document.querySelector<HTMLLinkElement>("link[rel=icon]");
if (icon) {
  icon.href = chalkMarkUrl;
  icon.type = "image/png";
}

// biome-ignore lint/style/noNonNullAssertion: #root is in index.html
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Root />
    {/* Hover names for every icon-only button, from its aria-label. */}
    <IconTips />
  </StrictMode>,
);
