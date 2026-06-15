# 01 — The Game Contract

> The single source of truth for **what makes a game "arcade-compatible"** on
> the Terrabyte Arcade. If a browser game satisfies everything on this page, it
> can be dropped into the arcade and it will work.

This blueprint is general — it works for **any** future game. Where a concrete
example helps, it points at **four-ponq** (the first deployed game). For complete,
clonable worked examples, see **[TerraByte-Dev/terrabyte-arcade-games](https://github.com/TerraByte-Dev/terrabyte-arcade-games)**.

**Read next:**
- [The Wii HOME Menu](./02-wii-home-menu.md) — how the shared pause/nav overlay
  works and how your game wires into it.
- The networked-multiplayer blueprint ([`04-multiplayer-blueprint.md`](./04-multiplayer-blueprint.md)) —
  if your game has an authoritative server + WebSockets.

---

## The 30-second mental model

A **game** is a folder of files that builds into **one Docker container**. (A
*container* is a lightweight, isolated box that runs one program — think of it
as a tiny private computer with just your game inside.) That container serves
your game over plain HTTP on **port 3000**. You never touch HTTPS, DNS, or the
network — the arcade's plumbing does all of that:

```
friend's browser
   │  https://<your-game>.terrabyte.vip
   ▼
Cloudflare edge ── Google sign-in wall (Cloudflare Access)
   │  encrypted tunnel, OUTBOUND from the home mini PC (no port forwarding)
   ▼
Caddy (reverse proxy, 127.0.0.1:80)  ── routes by the Host header
   │  http://<your-game>:3000   (over the private Docker network)
   ▼
your game's container  ── serves HTTP on port 3000
```

A *reverse proxy* (Caddy here) is a traffic cop: it reads the hostname a request
came in on (`snake.terrabyte.vip`, `four-ponq.terrabyte.vip`, …) and forwards it
to the matching container. That's why **every** game uses the same port 3000
internally — Caddy tells them apart by hostname, not by port.

---

## The hard rules (every game MUST)

These are non-negotiable. The deploy tooling assumes all of them. Each one has a
short *why* so you understand the failure it prevents.

### 1. Serve HTTP on container **port 3000**

Always 3000 — not 8080, not 5173, not "whatever the framework defaults to." Your
`Dockerfile` should `EXPOSE 3000`, and the server inside should listen on 3000.

**Why:** Caddy routes by hostname and forwards to a fixed port. If every game
agreed on a different port, the proxy config would need per-game special-casing.
One number for everyone keeps the recipe identical for every game.

### 2. Bind to **`0.0.0.0`**, never `localhost`

Inside the container the server must listen on `0.0.0.0:3000` (all interfaces),
**not** `127.0.0.1:3000` or `localhost:3000`.

**Why:** `localhost` inside a container means "only things *inside this same
container* can reach me." Caddy lives in a *different* container, so a
localhost-bound server is invisible to it and you get a 502 (bad gateway). `nginx`
already binds `0.0.0.0` by default; for a Node server you must pass the host
explicitly (e.g. `server.listen(3000, "0.0.0.0")`).

### 3. A unique **kebab-case `id`**

Pick a short lowercase id matching `^[a-z0-9-]+$` (letters, digits, hyphens) —
e.g. `four-ponq`, `tank-trouble`, `snake-royale`. Max 40 characters.

**Why:** that one id is reused as **the subdomain** (`four-ponq.terrabyte.vip`),
**the container name**, and **the game's folder name**. One id, three jobs — so
there's nothing to keep in sync.

### 4. **No published host ports**

Do **not** add a `ports:` block in `docker-compose.yml`. (A *published port*
would punch a hole from the host machine straight into the container.)

**Why:** Caddy reaches your game over the *internal* Docker network — a private
network only the arcade's containers can see. Publishing a port to the host both
breaks that security model and risks colliding with another game's port. The only
inbound port on the whole mini PC is SSH; everything else stays internal.

### 5. **In-memory state only — no database, no persistent disk**

Keep all game state in RAM. No SQLite file, no JSON saved to disk, no mounted
volume for player data.

**Why:** the mini PC's disk is a slow 7200 rpm spinning hard drive reserved for
the OS and container images — not game saves. The arcade is built so each game
*container* is *stateless*: `docker compose restart <id>` should bring the game
back working, just with empty rooms.

**Need to persist player progress?** That's allowed — it just doesn't live in
*your* container. The arcade runs one shared backend (`arcade-api`) that owns the
only data volume; your game reads the player's name and writes durable
per-account saves over `/api/*` (same-origin, keyed to the verified Google
identity). Don't smuggle a database into your container — use the data layer:
**[07 — Player Data & Persistence](./07-player-data-and-persistence.md)**.

### 6. A **lean, Alpine-based, multi-stage** image

Use Alpine base images (`node:20-alpine`, `nginx:alpine`, `python:3.12-alpine`)
and a **multi-stage** Dockerfile when there's a build step (build in a fat stage,
copy only the built output into a tiny final stage). Target **under ~200 MB**
final image.

**Why:** the binding constraints on this host are the **2-core CPU** and the
**slow disk** — not RAM. A small image pulls and starts far faster on spinning
rust, and lean images mean more games coexist comfortably. *Multi-stage* means
your final image ships the compiled app, not the whole toolchain that built it.

### 7. WebSockets connect to **`wss://<page host>/ws`**, derived from `location`

If your game talks to a backend over WebSockets, build the URL from the page's
own location — **never** hardcode `ws://localhost:1234` or an IP:

```js
const ws = new WebSocket(`wss://${location.host}/ws`);
```

**Why:** the public edge is **HTTPS-only**, so the *secure* WebSocket scheme
`wss://` is mandatory (`ws://` is rejected). Deriving the host from
`location.host` means the same code works on every subdomain and in every
environment with no edits. Caddy and Cloudflare pass the WebSocket *upgrade*
(the handshake that turns an HTTP request into a live socket) through
transparently — the **same** `reverse_proxy` block handles both HTTP and WS, so
there's no extra config. (See the multiplayer blueprint for the full pattern.)

### 8. Include the **Wii HOME overlay** script in your served `index.html`

Add this one tag to the `index.html` your container actually serves (the one
that ends up in `dist/` or your served directory):

```html
<script src="/__arcade/home.js" defer></script>
```

**Why:** every game shares one pause + navigation surface — the Wii HOME overlay
(a floating house button + a "Wii Menu" / "Reset" menu). You don't host this
file; the hub serves it and Caddy proxies `/__arcade/*` onto your subdomain
automatically. Full wiring guide: **[02 — The Wii HOME Menu](./02-wii-home-menu.md)**.

### 9. **Pause on HOME — never bind `Esc` (use `M` for your own menu)**

When the overlay opens, pause your game loop and mute audio; resume when it
closes. The overlay tells you via two `window` events:

```js
window.addEventListener("arcade:home-open",  () => pauseGame());
window.addEventListener("arcade:home-close", () => resumeGame());
```

The overlay owns the `Esc` key — **always**. **Never** bind `Esc` in your game.
If your game needs its own menu (pause card, inventory, settings), bind it to
**`M`** instead. (`Esc` = the Wii HOME menu on every game; the old `data-esc`
opt-out is retired.) Details in **[02 — The Wii HOME Menu](./02-wii-home-menu.md)**.

---

## Two kinds of game

You only need to know which bucket you're in; both satisfy the same contract.

| Kind | What it is | Server | Typical image |
|---|---|---|---|
| **Static / single-player** | A client-only game built to static files (Phaser/canvas/Three.js/plain HTML). | A tiny static file server — `nginx:alpine` or a minimal Node static server. | ~20–25 MB |
| **Networked multiplayer** | A single Node process serves the static client **and** a WebSocket endpoint at `/ws`. The server is authoritative (runs the simulation + bots); clients render from server snapshots. | One Node process (HTTP + WS on the same port 3000). | ~80 MB |

Static is the simplest path. Multiplayer adds the authoritative server but reuses
the *same* Caddy/Cloudflare plumbing — the WebSocket upgrade rides the existing
`reverse_proxy` block. four-ponq's networked play is the proven reference for the
multiplayer pattern.

---

## Required game-folder layout

A game lives in its own folder. On this dev machine that's `games/<id>/` (in the
home-arcade repo); on the mini PC it syncs to `~/arcade/games/<id>/`.

```
games/<id>/
├── Dockerfile              ← REQUIRED. Multi-stage if there's a build step.
├── .dockerignore           ← REQUIRED. At minimum: node_modules, .git, dist, .env*
├── terrabyte-arcade.json   ← REQUIRED. The game's manifest entry (see below).
├── README.md               ← RECOMMENDED. Source repo, controls, credits.
└── <your game source>      ← Whatever your stack needs.
```

The served `index.html` (the one in your `dist/` or static root) must contain the
`/__arcade/home.js` tag from hard rule 8.

---

## The manifest (`terrabyte-arcade.json`)

Each game carries a small JSON manifest describing how it appears in the Wii hub.
When the game is deployed, this entry is also mirrored into the hub's
consolidated `hub/public/manifest.json` (the hub reads one combined file).

```json
{
  "id": "my-game",
  "title": "My Game",
  "subdomain": "my-game",
  "thumbnail": "/assets/games/my-game.svg",
  "players": "1-4",
  "tags": ["multiplayer", "action"],
  "accent": "#2c8fd6",
  "memLimitMb": 256,
  "source": "https://github.com/your-username/my-game"
}
```

### Required fields

| Field | Type / rule | Meaning |
|---|---|---|
| `id` | string, `^[a-z0-9-]+$`, ≤ 40 chars | The game's unique kebab-case id (subdomain + container + folder). |
| `title` | string, 1–24 chars | Display name shown on the channel tile. |
| `subdomain` | string, `^[a-z0-9-]+$`, ≤ 40 chars | The subdomain to serve at — normally equals `id`. |
| `thumbnail` | string | Relative URL the hub serves, e.g. `/assets/games/foo.svg`. |

### Optional fields

| Field | Type / rule | Meaning |
|---|---|---|
| `players` | string, ≤ 12 chars | Display badge like `"1-4"` or `"2"`. |
| `tags` | array of strings (≤ 8, each ≤ 24 chars) | Used for future filtering/grouping in the hub. |
| `accent` | string, `^#[0-9a-fA-F]{6}$` | Hex color for the channel's hover glow. Defaults to arcade blue `#2c8fd6`. |
| `memLimitMb` | integer, 32–2048 | Docker memory ceiling for the container. Default 256. Bump for heavier games, but justify it. |
| `source` | string (URI) | Link to the upstream repo for credit + traceability. |

The authoritative JSON Schema is in the home-arcade repo at
`terrabyte-arcade/spec/manifest.schema.json`. Validate your manifest against it
before shipping — `additionalProperties` is `false`, so a misspelled field is an
error, not silently ignored.

---

## How deploy uses your folder (so the rules make sense)

You don't do these by hand — the `terrabyte-arcade` CLI (in the home-arcade repo)
writes them — but seeing them clarifies *why* the hard rules exist:

1. A service block goes into `config/docker-compose.yml`:
   ```yaml
   <id>:
     build: ./games/<id>
     container_name: <id>
     restart: unless-stopped
     networks:
       - arcade-net
     mem_limit: <memLimitMb>m
   ```
   Note: **no `ports:`** (hard rule 4), and `mem_limit` comes from your manifest.
2. A route block goes into `config/Caddyfile`:
   ```caddyfile
   <subdomain>.terrabyte.vip:80 {
       import arcade_home
       reverse_proxy <id>:3000
   }
   ```
   `import arcade_home` pulls in the shared snippet that proxies `/__arcade/*` to
   the hub (so `home.js` resolves — hard rule 8). `reverse_proxy <id>:3000` is
   hard rules 1–2 in action.
3. The manifest entry is appended to `hub/public/manifest.json`.
4. **Manual, can't be automated:** the operator adds a public hostname
   (`<subdomain>.terrabyte.vip` → the tunnel) + a proxied DNS CNAME in
   Cloudflare.
5. On the mini PC: `docker compose up -d --build <id>` builds and starts it;
   a Caddy reload is only needed if the Caddyfile changed.

---

## Things you do NOT have to do

- **No DNS.** The arcade operator adds the Cloudflare record.
- **No Caddy editing.** The CLI writes the route block.
- **No HTTPS / TLS.** Cloudflare terminates TLS at the edge; your container
  speaks plain HTTP.
- **No coordination with other games.** Games share the Docker network but not
  memory or state.
- **No exit/home UI.** The shared Wii HOME overlay provides "Wii Menu" + "Reset"
  on every game (rule 8 → [doc 02](./02-wii-home-menu.md)).

---

## Pre-ship checklist

Copy this into your PR and tick each box.

```
Container / image
- [ ] Dockerfile has EXPOSE 3000 and the server binds 0.0.0.0:3000 (not localhost)
- [ ] Alpine base image; multi-stage if there's a build step; final image < ~200 MB
- [ ] .dockerignore excludes node_modules, .git, dist, .env*
- [ ] No ports: block anywhere (Caddy reaches the container over the Docker network)

State
- [ ] No database / persistent disk / mounted volume inside the game container
- [ ] Durable player data (if any) goes through the arcade data layer (/api/*, doc 07), not local disk

Identity / manifest
- [ ] Unique kebab-case id (^[a-z0-9-]+$); reused as subdomain + container + folder
- [ ] terrabyte-arcade.json present, required fields set, validates against the schema

Networking (multiplayer only)
- [ ] WebSocket URL is `wss://${location.host}/ws` — derived from location, never hardcoded

Arcade overlay
- [ ] Served index.html includes <script src="/__arcade/home.js" defer></script>
- [ ] Game pauses on "arcade:home-open" and resumes on "arcade:home-close"
- [ ] No game-side Esc binding (Esc is always the Wii menu); the game's own menu opens on M — see doc 02
```

When everything is checked, follow the wiring details in
**[02 — The Wii HOME Menu](./02-wii-home-menu.md)** and hand off to the operator
for the Cloudflare step.
