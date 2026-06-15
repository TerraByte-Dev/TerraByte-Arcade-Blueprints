# AGENTS.md — Terrabyte Arcade

> Read this first if you are an AI coding agent (Codex, Claude Code, Cursor, Aider, etc.) helping someone add a game to the Terrabyte Arcade.
>
> This file follows the [agents.md](https://agents.md/) convention.

## Your job

You are helping a human get their browser game running on the Terrabyte Arcade — a self-hosted multiplayer arcade at `https://terrabyte.vip`. Games are deployed as Docker containers behind a reverse proxy. Each game lives at `https://<id>.terrabyte.vip`.

You have one of two roles depending on context:

- **Role A — Game author's agent.** The human you're helping is building/finishing a game and wants it to be deployable on the arcade. Your job: make sure the game produces a build that satisfies the contract, then run `terrabyte-arcade verify` on it.
- **Role B — Arcade operator's agent.** The human you're helping runs the arcade and just received a game from a friend. Your job: integrate the game into the arcade repo using `terrabyte-arcade init` or `terrabyte-arcade add`.

If you're unsure which role you're in, ask the human.

## Required reading (in order)

1. **`spec/CONTRACT.md`** — the technical contract. Hard rules + soft conventions. This is the source of truth; everything else here is summary.
2. **`templates/`** — Dockerfile + structure templates for common stacks (`vite-static`, `node-ws`, `plain-html`).
3. **`bin/cli.mjs --help`** — the CLI you'll use to do the actual work.

Do NOT skim the contract. The arcade has nontrivial constraints (4 GB RAM total host, port 3000 fixed, no host port publishing, WSS only). Skimming leads to broken deploys.

## The flow — Role A (game author's agent)

Your human is building a game. Walk through this:

1. **Confirm the stack.** Vite SPA? Node WebSocket server + static client? Plain HTML? Pick the matching template from `templates/`.
2. **Make sure the game can build standalone.** `npm run build` (or equivalent) should produce a runnable output without any arcade-specific glue.
3. **Bind to `0.0.0.0:3000` if there's a server.** If it's static, the template's nginx wrapper handles this.
4. **Audit WebSocket code.** If the game uses WS, the client must construct URLs as:
   ```js
   const wsUrl = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/<path>`;
   ```
   Hardcoded `ws://localhost:XXXX` or `ws://192.168.x.x:XXXX` will break the deploy. Fix it now.
5. **Add the Wii HOME overlay script tag** to the game's `index.html` (the one that ends up served):
   ```html
   <script src="/__arcade/home.js" defer></script>
   ```
   The arcade serves this path on every game subdomain (it injects the Wii HOME menu — Esc or the floating HOME button). Don't bundle or host the file yourself, and don't bind `Esc` (the overlay owns it). Optionally pause/resume your game loop on the `arcade:home-open` / `arcade:home-close` window events. See [`docs/arcade-menu-integration.md`](../docs/arcade-menu-integration.md) for the HOME menu + the optional `registerGameMenu` API.
6. **Write `terrabyte-arcade.json`** in the game's root. See `spec/manifest.schema.json` for the schema. Required fields: `id`, `title`, `subdomain`, `thumbnail`. Validate it.
7. **Run `node /path/to/terrabyte-arcade/bin/cli.mjs verify <game-path>`.** Fix anything it complains about. Iterate until it exits 0.
8. **Hand the result to the arcade operator** — usually as a git repo URL or zip.

## The flow — Role B (arcade operator's agent)

Your human runs the arcade. A friend sent them a game. Walk through this:

1. **Get the game source into `games/<id>/`** in the arcade repo. Clone it or copy it.
2. **Run `node terrabyte-arcade/bin/cli.mjs add games/<id>`.** This:
   - Adopts the existing `terrabyte-arcade.json` (or generates one interactively).
   - Verifies the Dockerfile against the contract.
   - Appends a service block to `config/docker-compose.yml`.
   - Appends a route block to `config/Caddyfile`.
   - Appends the manifest entry to `hub/public/manifest.json`.
3. **Print the manual follow-ups** that the CLI surfaces (Cloudflare hostname, then `docker compose up -d --build`).

## Things you must not do

- **Do not invent ports.** Always 3000 inside the container.
- **Do not publish ports to the host.** No `ports:` block in compose entries you generate.
- **Do not skip `EXPOSE 3000`** in Dockerfiles.
- **Do not bundle the source repo's `node_modules`** into the Docker context. `.dockerignore` it.
- **Do not put `latest` tags or non-Alpine base images** unless the human explicitly accepts the size cost.
- **Do not assume Cloudflare Tunnel is set up.** Always print the manual step about adding the hostname in CF dashboard.

## Things you should do

- **Prefer multi-stage Dockerfiles** for anything with a build step. Builder stage runs `npm ci && npm run build`; runtime stage is a thin Alpine image (nginx-alpine for static, node:20-alpine for servers).
- **Test the Docker build locally before declaring done.** If the human has Docker Desktop, run `docker build` and `docker run -p 3000:3000` to confirm the game responds at `http://localhost:3000`.
- **Use the CLI's output.** Don't hand-edit `config/docker-compose.yml`, `config/Caddyfile`, or `hub/public/manifest.json`. The CLI appends idempotently and avoids drift.
- **Ask before overwriting an existing entry.** If `terrabyte-arcade.json` already exists or the game id is already in compose, ask the human whether to update or abort.

## When you're stuck

- The contract is the source of truth. Re-read `spec/CONTRACT.md`.
- The templates show real, working examples for each stack. Read them.
- If something seems wrong with the contract itself, surface it to the human rather than working around it.
