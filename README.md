# Blackboard

The site for blackboard-research.com. `/` is the landing page. `/app/` is the workspace.

The workspace keeps the channel, agents, threads, and settings. The right sidebar opens empty. The terminal, the changes view, and run logs stay out of the launcher.

The public site is one AWS host. CloudFront serves the landing page and `/app` from S3, and sends `/chat` to the OpenCode proxy in `proxy/`. The browser never sees the OpenRouter key. That key lives only in Secrets Manager. `pnpm dev` opens the workspace against a core on this machine.

## Build

```bash
pnpm install
pnpm build
pnpm preview
```

`pnpm preview` serves `dist/` at http://127.0.0.1:4173/. Put a file at `site/demo.mp4` before `pnpm build` to fill the demo frame.

## Publish

`pnpm build` writes `dist/`. `python3 proxy/host.py dist /tmp/blackboard-chat/index.js` uploads that directory and the chat proxy. It reads `OPENROUTER_API_KEY` from the environment and stores it in Secrets Manager. The workflow on `main` only checks that the site builds.

The live host is `https://d22dnii0gwn9hn.cloudfront.net` until `blackboard-research.com` uses the Route 53 nameservers for this account.
