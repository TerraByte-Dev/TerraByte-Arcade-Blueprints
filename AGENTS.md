# AGENTS.md — building a game for the Terrabyte Arcade

You are helping a friend build a small browser game for the **Terrabyte Arcade** (a
friends-only Wii-style web arcade). Your job is to produce a **contract-compliant game
folder** that the arcade owner can deploy. You do **not** deploy it yourself.

## Read these first
1. **[`terrabyte-arcade/spec/CONTRACT.md`](./terrabyte-arcade/spec/CONTRACT.md)** — the hard rules (canonical).
2. **[`blueprints/01-the-game-contract.md`](./blueprints/01-the-game-contract.md)** — the readable version + why.
3. **[`blueprints/02-wii-home-menu.md`](./blueprints/02-wii-home-menu.md)** — the HOME overlay integration.
4. For multiplayer: **[`blueprints/04-multiplayer-blueprint.md`](./blueprints/04-multiplayer-blueprint.md)** (+ `06-session-layer.md`).

## Build the game
- Build in **`active-development/<id>/`** where `<id>` is a unique **kebab-case** name
  (`^[a-z0-9-]+$`) — it becomes the subdomain, container, and folder name.
- Start from a stack template in **[`terrabyte-arcade/templates/`](./terrabyte-arcade/templates/)**:
  `vite-static` (Phaser/Three/Pixi/canvas SPA), `node-ws` (real-time multiplayer), or
  `plain-html` (single page, no build).
- Copy **[`terrabyte-arcade/spec/arcade-home.d.ts`](./terrabyte-arcade/spec/arcade-home.d.ts)**
  to `src/arcade-home.d.ts` (TS games) so the overlay API is typed.

## The hard rules (every game MUST)
- Serve HTTP on **port 3000**, bind **`0.0.0.0`** (never `localhost`/`127.0.0.1`).
- `EXPOSE 3000` in the Dockerfile; **no published host ports** (no `ports:` block).
- WebSockets use **`` `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws` ``** — never a hardcoded host or IP.
- **In-memory state only** — no database, no disk saves, no volumes.
- Small **Alpine** image (multi-stage if there's a build step), < ~200 MB.
- `index.html` includes **`<script src="/__arcade/home.js" defer></script>`**.
- **Pause** the game loop on the `arcade:home-open` window event, **resume** on
  `arcade:home-close`. **NEVER bind `Esc`** — the arcade overlay owns it (capture-phase).
  Use **`M`** for the game's own menu. Guard every `window.__arcadeHome?.…` call with `?.`
  (the overlay 404s in local dev — the game must boot without it).
- Write the manifest **`terrabyte-arcade.json`** (validate against
  `terrabyte-arcade/spec/manifest.schema.json`); fill its `info` block
  (`description`, `controls[]`, `rules[]`).

## Verify, don't deploy
- Run **`node terrabyte-arcade/bin/cli.mjs verify active-development/<id>`** and fix
  everything it flags. Exit 0 = ready.
- **Do NOT** attempt to deploy, SSH anywhere, edit Cloudflare/DNS, or touch any server or
  arcade infrastructure — you have no access and it's the arcade owner's job. Your
  deliverable is the verified game folder. When it passes, point the friend to
  [`SUBMIT.md`](./SUBMIT.md).

## Optional polish
- **Art:** scaffold an `art/` brief so sprites can be generated later — see CONTRACT rule
  14 (`SPRITE-SPEC.md` + `ITEM-LIST.md` + `AGENTS.md`).
- **Multiplayer roster:** push the live player list with
  `window.__arcadeHome?.setPlayers?.(players)` so the arcade's P1–P4 strip shows who's seated.
- A `README.md` in your game folder (controls, credits) helps the owner.
