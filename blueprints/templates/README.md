# Dockerfile Templates

These are copy-paste starting points for your game's **`Dockerfile`** — the
recipe Docker follows to build your game into a container image that serves HTTP
(and, for multiplayer, WebSockets) on **container port 3000**. Pick the one that
matches your game's stack, copy it to `games/<id>/Dockerfile` in the home-arcade
repo, and rename it (drop the `.vite-static` / `.plain-html` / `.node-ws` suffix
— Docker looks for a file literally named `Dockerfile`).

> These three files are byte-for-byte copies of the canonical templates that live
> **in the home-arcade repo** under `terrabyte-arcade/templates/<stack>/Dockerfile`.
> They're duplicated here so this blueprint folder is self-contained. If you ever
> change a template, change it in the repo's `terrabyte-arcade/templates/` too —
> that copy is what the `terrabyte-arcade` CLI actually uses when it scaffolds a
> game.

---

## Which template fits which game?

| File | Use it when your game is… | Runtime that serves :3000 | Final image |
|---|---|---|---|
| [`Dockerfile.vite-static`](./Dockerfile.vite-static) | A **static SPA with a build step** (Vite / webpack / esbuild → `dist/`) — Phaser, Three.js, Pixi, a canvas game. | `nginx:alpine` serving `dist/` | ~25 MB |
| [`Dockerfile.plain-html`](./Dockerfile.plain-html) | **Plain HTML + assets, no build step** — hand-written `index.html`, a couple of JS/CSS files, images. | `nginx:alpine` serving the folder | ~20 MB |
| [`Dockerfile.node-ws`](./Dockerfile.node-ws) | **Networked multiplayer** — one Node process serves the client *and* a WebSocket endpoint at `/ws`. | `node` running your server | ~80 MB |

**Not sure?** Two questions decide it:

1. **Does your game talk to a server over WebSockets (friends share live state)?**
   Yes → `node-ws`. No → one of the two static templates.
2. **Does your game have a build/bundle step** (`npm run build` producing a
   `dist/`)? Yes → `vite-static`. No (you ship raw HTML/JS) → `plain-html`.

---

## What every template guarantees (the contract, baked in)

All three templates already satisfy the arcade's hard rules so you don't have to
wire them by hand:

- **`EXPOSE 3000`** and the server listens on port **3000** — the one port Caddy
  forwards to. (The two static templates rewrite nginx's config to `listen 3000`;
  the node-ws server must bind `0.0.0.0:3000` — see below.)
- **Lean Alpine, multi-stage** where there's a build step — the heavy toolchain
  (Vite, TypeScript, dev deps) never ships in the final image, which matters on
  the mini PC's slow disk.
- **`Cache-Control: no-cache` on `index.html`** so a redeploy's new game code and
  the shared `/__arcade/home.js` HOME overlay show up immediately; content-hashed
  `/assets/*` are cached forever (`immutable`), which is safe because their
  filename changes when their content does.

### A node-ws caveat you must handle yourself

The two nginx templates are turn-key. The `node-ws` template is a **starting
skeleton** — it assumes a single `server.js` plus a `public/` folder. A real
multiplayer game (like four-ponq) has a client build step and a compiled server,
so you'll adapt it. Two things the template can't do for you:

- **Bind `0.0.0.0`, never `localhost`.** Your server must call
  `server.listen(3000, "0.0.0.0")`. A `localhost`/`127.0.0.1` bind is invisible
  to Caddy (a different container) and yields a 502.
- **The ESM-package / CommonJS-server marker.** If your `package.json` is
  `"type": "module"` but your server compiles to CommonJS, Node crashes at
  startup. The fix (a tiny `dist-server/package.json` with `{"type":"commonjs"}`)
  and the full three-stage build are spelled out in
  [`04-multiplayer-blueprint.md`](../04-multiplayer-blueprint.md#g-build--packaging).

---

## Where to go next

- **Building the game folder and meeting the contract** →
  [`01-the-game-contract.md`](../01-the-game-contract.md) (also covers
  `.dockerignore` and the `terrabyte-arcade.json` manifest you need alongside the
  Dockerfile).
- **Deploying** — the service block, the Caddy route, Cloudflare, and the sync →
  [`the owner deploy step`](../the owner deploy step). Step 1 there picks the template
  for you and explains the multi-stage build in context.
- **Writing the multiplayer server** the `node-ws` template runs →
  [`04-multiplayer-blueprint.md`](../04-multiplayer-blueprint.md).
