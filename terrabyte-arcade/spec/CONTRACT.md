# The Terrabyte Arcade Game Contract

> The canonical spec for a "terrabyte-arcade-compatible" game.
> Any browser game that satisfies this contract can be dropped into the arcade.

This is the source of truth. The CLI, the templates, the agent instructions, and any humans adding games all derive from this document.

---

## 1. What a game is

A **game** is a directory containing:

- All source files needed to build and run the game in a browser.
- A `Dockerfile` describing how to build a runtime container image.
- A `.dockerignore`.
- A `terrabyte-arcade.json` manifest entry (or, equivalently, an entry appended to the hub's `public/manifest.json`).

The game runs as a single Docker container. The container serves HTTP on **port 3000** internally. Caddy (the arcade's reverse proxy) sits in front and routes `<id>.terrabyte.vip` traffic to the container.

## 2. The hard rules

Every game **MUST**:

1. **Expose exactly port 3000** inside the container. Not 8080, not 5173, not "whatever the framework picks". Always 3000. The Dockerfile should `EXPOSE 3000`. The server inside should bind to `0.0.0.0:3000`.
2. **Listen on `0.0.0.0`**, not `127.0.0.1` or `localhost`. Binding to localhost inside a container makes the server unreachable from outside the container.
3. **Have a unique kebab-case `id`** matching `^[a-z0-9-]+$` (e.g. `four-ponq`, `tank-trouble`, `snake-royale`). The id is used for the subdomain, the container name, and the directory name.
4. **Build to a small image** — under 200 MB final image size. Use Alpine-based base images (`node:20-alpine`, `nginx:alpine`, `python:3.12-alpine`). Multi-stage Dockerfiles for anything with a build step.
5. **Not publish ports to the host.** No `ports:` block in docker-compose. Caddy reaches the container over the internal Docker network. Publishing ports breaks the security model.
6. **Use `wss://${location.host}` for WebSockets**, not `ws://localhost:XXXX` or any hardcoded host. The arcade is served behind HTTPS at Cloudflare; only secure WebSockets work.
7. **Not require persistent disk state.** Persistent disk state is not supported; if a future game truly needs it, the contract and schema must be extended first. The 500 GB HDD on the mini PC is for the OS and Docker images, not game saves. Use in-memory state. *(This rule governs **game** containers. Shared infra services — Caddy's `caddy_data`, the `arcade-api` hub backend's `arcade_api_data` feedback volume — may use named volumes; they are not games.)*
8. **Include the Wii HOME overlay script** in the served `index.html`:
   ```html
   <script src="/__arcade/home.js" defer></script>
   ```
   The arcade injects the Wii HOME menu — **`Esc` opens it on every game** ("Wii Menu" + "Reset"); on touch devices a floating HOME button does too (it's hidden on keyboard/mouse). Its accent matches the player's hub profile theme. You don't host this file — the `/__arcade/*` route comes free via the `arcade_home` Caddy snippet on every game subdomain.

   Full menu-integration guide + the optional `registerGameMenu` API: [`docs/arcade-menu-integration.md`](../../docs/arcade-menu-integration.md).

Every game **SHOULD**:

9. **Cap memory.** The arcade host has 4 GB total. Each game should declare `memLimitMb` in its manifest (default: 256). The CLI translates this to `mem_limit:` in compose.
10. **Be stateless across restarts.** `docker compose restart <id>` should leave the game working, just with empty rooms. No on-disk databases for player data.
11. **Handle the path prefix transparently.** Games are served from the root of their subdomain (`https://four-ponq.terrabyte.vip/`), not from a path (`https://terrabyte.vip/four-ponq/`). All relative URLs in your HTML should "just work".
12. **Pause on the HOME menu; `Esc` is the arcade's, `M` is yours.** Pause your game loop when the `arcade:home-open` window event fires, and resume on `arcade:home-close`. **Never bind `Esc`** — the overlay owns it (capture phase) to toggle itself on every game, so a game-side `Esc` binding double-handles and fights it. If your game needs its own menu (pause card, inventory, settings), bind it to **`M`** instead. (The old `data-esc="off"` opt-out is retired; `Esc` always opens the Wii menu.)
    ```js
    window.addEventListener("arcade:home-open", () => pauseGame());
    window.addEventListener("arcade:home-close", () => resumeGame());
    ```
    Full guide + the optional `registerGameMenu` API (game-specific pause-menu buttons): [`docs/arcade-menu-integration.md`](../../docs/arcade-menu-integration.md).
13. **Report your roster (multiplayer games).** Push the live player list to the overlay so its Wii **P1–P4 strip** shows who's actually seated (placeholders for empty slots, a CPU tag for bots, `(you)` on the local seat):
    ```js
    window.__arcadeHome?.setPlayers?.(players); // players: { slot?, name?, connected?, isBot?, you? }[]
    ```
    Guard with `?.` (the overlay is absent in local dev). Single-player games can skip this — the strip stays as four `Open` placeholders. Full API: [`setPlayers`](../../docs/arcade-menu-integration.md#the-optional-player-roster-api-setplayers).
14. **Scaffold the art brief** so sprites can be generated externally without code changes. Keep an `art/` folder with three files: **`SPRITE-SPEC.md`** (the HOW — art style/direction, per-asset look, exact pixel sizes, the **filename convention**), **`ITEM-LIST.md`** (the WHAT — a flat by-filename checklist with status markers: 🗂 to-generate · 🔄 regen · ✅ forged+wired), and **`AGENTS.md`** (the Codex-facing instructions, auto-read when the owner runs `codex --yolo` in `art/`). Scaffold all three at once by copying the whole [`terrabyte-arcade/templates/art/`](../templates/art/) folder into the game's `art/` (it ships the canonical `AGENTS.md` plus `SPRITE-SPEC.md` + `ITEM-LIST.md` stubs to fill in). The generator is the **`agent-sprite-forge`** Codex skill (`https://github.com/0x0funky/agent-sprite-forge`, driven with `$generate2dsprite`); finished PNGs drop into `art/sprites/` **by filename** and the loader falls back to placeholders until each lands, so the game stays playable mid-art. **Exception:** assets that should be photorealistic (e.g. a casino dealer) get a **`🎞 hyper-real`** flag in the spec — those skip the forge and use a photoreal model instead. Template + optional helpers (`check_sprite_assets.py`, `sprite-forge-output/export_assets.py`): see [`games/necrobyte-rivals/art/`](../../games/necrobyte-rivals/art/). This is the project's standing art pipeline (home-arcade `CLAUDE.md` playbook A) — every game should have it from day one.

## 3. Required files in a game directory

```
games/<id>/
├── Dockerfile              — REQUIRED. Multi-stage if there's a build step.
├── .dockerignore           — REQUIRED. At minimum: node_modules, .git, dist, .env*
├── terrabyte-arcade.json   — REQUIRED. The game's manifest entry (see schema below).
├── art/SPRITE-SPEC.md      — RECOMMENDED. Art brief — the HOW (rule 14).
├── art/ITEM-LIST.md        — RECOMMENDED. Art checklist — the WHAT (rule 14).
├── src/arcade-home.d.ts    — RECOMMENDED (TS games). COPY of the canonical overlay
│                             type surface — see below.
├── README.md               — RECOMMENDED. Source repo, controls, credits.
└── <your game source>      — Whatever your stack needs.
```

**The HOME overlay is universal — never forked per-game.** It is one file
(`hub/public/__arcade/home.js`) served by the hub onto every subdomain; you only
load it (rule 8) and react to its events (rule 12). TypeScript games copy the
**canonical type surface** [`terrabyte-arcade/spec/arcade-home.d.ts`](./arcade-home.d.ts)
to `src/arcade-home.d.ts` (an ambient `.d.ts`). That file's header is also the
**canonical keybind contract**: `Esc` = the universal overlay (overlay-owned — never
bind it), `M` = your own in-game menu; the overlay handles its own Arrow/Tab/Enter
nav. When the overlay API changes it's edited in one place (the canonical file +
`home.js`) and re-synced to every game, so the contract never drifts game-to-game.

## 4. The manifest entry

Each game has a `terrabyte-arcade.json` in its own directory. When deployed, this entry is also reflected in `hub/public/manifest.json` (the hub reads from one consolidated file).

```json
{
  "id": "four-ponq",
  "title": "Four Ponq",
  "subdomain": "four-ponq",
  "thumbnail": "/assets/games/four-ponq.svg",
  "players": "1-4",
  "tags": ["multiplayer", "action"],
  "accent": "#2c8fd6",
  "memLimitMb": 256,
  "source": "https://github.com/Deaxohn/four-ponq"
}
```

**Required fields:** `id`, `title`, `subdomain`, `thumbnail`.

**Optional fields:**
- `players` — display string, e.g. `"1-4"`, `"2"`, `"1"`. Shown as a badge on the channel tile.
- `tags` — short strings used for filtering/grouping in future hub views.
- `accent` — hex color for the channel's hover glow. Defaults to arcade blue (`#2c8fd6`).
- `memLimitMb` — Docker memory ceiling. Default 256. Bump for heavier games but justify it; we have a 4 GB total budget.
- `source` — URL to the upstream repo (credit + traceability; shown as a link in the hub's **Game info** panel).
- `info` — **`{ description?, controls?: string[], rules?: string[] }`**. Powers the hub's right-click → **Game info** panel (what the game is, how to play, the controls). **Fill this in** so players know how to play before they click in — the hub shows "this game hasn't added details yet" when it's missing. Example:
  ```json
  "info": {
    "description": "1v1 tower-defense duel — outlast your rival.",
    "controls": ["Mouse — build / upgrade towers", "M — in-game menu", "Esc — Wii HOME menu"],
    "rules": ["Defend your lane", "Send creeps at your rival", "Reduce their lives to zero to win"]
  }
  ```

The JSON schema is at `terrabyte-arcade/spec/manifest.schema.json`. Validate before submitting.

## 5. Supported stacks (with templates)

The CLI ships templates for these common cases. If your stack isn't listed, write your own Dockerfile that satisfies sections 1-3 and the CLI's `verify` command will check it.

| Stack | Template | Final image size | When to use |
|---|---|---|---|
| **Static / SPA** (Vite, webpack, plain HTML) | `vite-static` | ~25 MB | Phaser, Three.js, Pixi.js, plain canvas games — anything that builds to a `dist/` folder of static files |
| **Node WebSocket server + static client** | `node-ws` | ~80 MB | Anything with real-time multiplayer (server is authoritative, clients are browser pages) |
| **Plain HTML** (no build step) | `plain-html` | ~20 MB | A single `index.html` + assets, no bundler |

See `terrabyte-arcade/templates/<stack>/` for each.

## 6. The deployment lifecycle

When a game is added to the arcade, the following happens (the CLI automates this):

1. Game source lands at `games/<id>/`.
2. `Dockerfile`, `.dockerignore`, and `terrabyte-arcade.json` are written if missing.
3. A new service block is appended to `config/docker-compose.yml`:
   ```yaml
   <id>:
     build: ./games/<id>
     container_name: <id>
     restart: unless-stopped
     networks:
       - arcade-net
     mem_limit: <memLimitMb>m
   ```
4. A new route block is appended to `config/Caddyfile`:
   ```caddyfile
   <subdomain>.terrabyte.vip:80 {
       import arcade_home
       reverse_proxy <id>:3000
   }
   ```
   (`import arcade_home` pulls in the shared snippet that proxies `/__arcade/*` to the hub, which serves the Wii HOME overlay script.)
5. The manifest entry is appended to `hub/public/manifest.json`.
6. **Manual step (cannot be automated):** the arcade operator adds the `<subdomain>.terrabyte.vip` hostname in the Cloudflare Tunnel dashboard, pointing at `localhost:80`.
7. `docker compose up -d --build` on the mini PC picks up the new service.

The CLI handles steps 2-5 and prints clear instructions for step 6.

## 7. The verify command

`terrabyte-arcade verify <path>` audits a game directory against this contract and exits non-zero if it fails. It checks:

- `Dockerfile` exists and contains `EXPOSE 3000`.
- `.dockerignore` exists and excludes at least `node_modules` (if applicable) and `.git`.
- `terrabyte-arcade.json` exists and validates against the JSON schema.
- No `ports:` published if a compose file is included.
- WebSocket client code (if found) uses `location.host`, not hardcoded URLs.
- An `index.html` references `/__arcade/home.js` (warning only — see hard rule 8).

Run it before submitting a game.

## 8. Things you do NOT need to do

- **You do not provision DNS.** The arcade operator does that in Cloudflare.
- **You do not configure Caddy.** The CLI writes the route block.
- **You do not handle HTTPS.** Cloudflare terminates TLS at the edge; your container speaks plain HTTP.
- **You do not need to coordinate with other games.** They share the Docker network but not memory or state.
- **You do not build your own exit/home UI.** The Wii HOME overlay (`/__arcade/home.js`, hard rule 8) provides the "Wii Menu" and "Reset" buttons on every game.
