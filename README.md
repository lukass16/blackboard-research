# Blackboard

The site for blackboard-research.com. `/` is the landing page. `/demo/` is the A-Lab demo: the workspace's chat with the paper attached and the answers prepared, so Enter reads the paper and lights its claims on the PDF. `/app/` is the workspace: the channel, the agent view, and the file reader, where the A-Lab link in the composer plays the same run with the paper's claims as highlights. Back in either returns to `/`. The preview host uses that same split.

The workspace keeps the channel, agents, threads, and settings. The preview opens with the agent view beside the channel. The terminal, the changes view, and run logs stay out of the launcher.

The public site is one AWS host. CloudFront serves the landing page and `/app` from S3, and sends `/chat` to the OpenCode proxy in `proxy/`. The browser never sees the OpenRouter key. That key lives only in Secrets Manager. `pnpm dev` opens the workspace against a core on this machine.

## Build

```bash
pnpm install
pnpm build
pnpm preview
```

`pnpm preview` serves `dist/` at http://127.0.0.1:4173/.

The landing page is built around the film, `site/media/blackboard-demo-v6.mp4`. Its poster and captions are in git; the 28 MB mp4 is not. Copy it there before `pnpm build` (the Project store keeps it at `media/demo-video/blackboard-demo-v6.mp4`), or the page shows the poster only. Once a publish has uploaded it, the bucket keeps it, and `host.py` stops a publish whose film is neither in `dist/` nor already in the bucket. A new cut gets a new name (`-v7`), since `media/` files are cached for a year.

## Publish

`pnpm build` writes `dist/`. `dist/index.html` is the landing page, `dist/demo/` the demo, and `dist/app/` the workspace. The demo page is the workspace build's `index.html`; it loads the same assets from `/app/` and picks the demo by its path. `python3 proxy/host.py --preview dist /tmp/blackboard-chat/index.js` uploads that directory under `preview/` and leaves the custom-domain DNS and bucket root alone. Without `--preview`, the same command uploads to the bucket root, which `blackboard-research.com` and `www` serve, and invalidates `/*`. It reads `OPENROUTER_API_KEY` from the environment only when that variable is set, and otherwise leaves the key already in Secrets Manager. The workflow on `main` only checks that the site builds; publishing is a manual run.

`https://d22dnii0gwn9hn.cloudfront.net` serves the preview.
