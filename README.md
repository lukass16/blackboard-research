# Blackboard

The site for blackboard-research.com. `/` is the landing page. `/app/` is the workspace.

The workspace keeps the channel, agents, threads, and settings. The right sidebar opens empty. The terminal, the changes view, and run logs stay out of the launcher.

This host serves pages. It does not run agents. `pnpm dev` opens the workspace against a core on this machine.

## Build

```bash
pnpm install
pnpm build
pnpm preview
```

`pnpm preview` serves `dist/` at http://127.0.0.1:4173/. Put a file at `site/demo.mp4` before `pnpm build` to fill the demo frame.

## Publish

Push to `main` runs `.github/workflows/pages.yml`, which publishes `dist/` to GitHub Pages. The custom domain is `blackboard-research.com`.
