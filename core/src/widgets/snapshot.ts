import { escapeHtml } from "./html.js";
import { WIDGET_KINDS, type Widget } from "./model.js";

// The page owns its look and is the same in light and dark Lilac, like any artefact.
const STYLE = `body{font:14px/1.5 system-ui,sans-serif;margin:24px;color:#1b1b1f}
h1{font-size:18px;margin:0 0 12px}
table{border-collapse:collapse}
th,td{padding:6px 14px 6px 0;text-align:left;border-bottom:1px solid #e4e4e8}`;

/** The widget as it is now, as an ordinary artefact page: a snapshot, which the widget never rewrites by itself. */
export function renderSnapshot(widget: Widget): string {
  const meta = {
    v: 1,
    id: `w-${widget.id}`,
    type: "view",
    title: widget.title,
    createdBy: widget.createdBy,
    createdAt: widget.createdAt,
  };
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${escapeHtml(widget.title)}</title>
<script type="application/json" id="lilac-artefact">
${JSON.stringify(meta).replace(/</g, "\\u003c")}
</script>
<style>${STYLE}</style>
</head>
<body>
<h1>${escapeHtml(widget.title)}</h1>
${WIDGET_KINDS[widget.kind].html(widget as never)}
</body>
</html>
`;
}
