# 05 — Troubleshooting & Gotchas (Building New Games)

This is the field guide for when a **new game you just built** misbehaves. It is
organized by **symptom → likely cause → fix**, so you can scan for the thing you
are actually seeing and jump straight to it.

It is the blueprint-flavored companion to the operations-focused
`docs/troubleshooting.md` (in the home-arcade repo), which covers
running-the-server problems like "I can't SSH in" or "the mini PC rebooted."
This doc focuses on the problems that show up while you are *adding a game* — the
overlay, the deploy cycle, WebSockets, and the Cloudflare login wall.

If you are new here, read these first — they explain the moving parts this doc
assumes you understand:

- [`01-the-game-contract.md`](./01-the-game-contract.md) — what makes a game
  arcade-compatible (port 3000, bind `0.0.0.0`, the overlay tag, etc.).
- the arcade owner[`the owner deploy step`](./the owner deploy step)apos;s deploy step — the deploy cycle for any game
  (static client-only served as files, or a networked server).
- [`04-multiplayer-blueprint.md`](./04-multiplayer-blueprint.md) — the networked
  shape (one Node process serves the client **and** a `/ws` WebSocket).

---

## How the request actually flows (so you can locate the break)

Almost every problem is "which layer is lying to me?" When something breaks,
walk the path a friend's click takes and find the first layer that misbehaves —
everything downstream of that is a symptom, not the cause.

```
[Friend's browser]
   │  https://your-game.terrabyte.vip
   ▼
[Cloudflare edge]          ← shows "Error 1xxx" pages; enforces the Google login (Access)
   │  encrypted tunnel (outbound from your house)
   ▼
[cloudflared on the mini PC]   ← systemd service: sudo systemctl status cloudflared
   │  forwards to localhost:80
   ▼
[Caddy reverse proxy]      ← routes by hostname (Host header); docker logs caddy
   │  reverse_proxy your-game:3000   over the docker network
   ▼
[Your game container]      ← serves HTTP on :3000; docker logs your-game
```

**Rule of thumb:** work from the outside in. If you see a *Cloudflare* error
page, the problem is at the tunnel or below. If the page loads but a *feature*
(overlay, multiplayer) is broken, the problem is in your container or your
client code.

**The three commands you will use constantly** (run on the mini PC after
`ssh <user>@<your-server>`):

```bash
docker ps                    # which containers are up? (look for "Up" vs "Restarting")
docker logs your-game        # your container's stdout/stderr — the #1 diagnostic
docker logs caddy            # the reverse proxy's view
```

---

## Symptom: the browser shows an OLD version after I deploy

**What you see:** you rebuilt and redeployed, but the page in your browser still
shows the previous version — old text, old layout, the bug you just fixed.

**Likely cause:** browser cache. Browsers aggressively cache `index.html` and
JavaScript. *Your* browser remembers the old page; a brand-new visitor would see
the fresh one.

**Why this is mostly already handled.** The static handlers in the arcade
deliberately send `Cache-Control: no-cache` for the files that change between
deploys, so a new visitor never gets a stale page:

- The **hub** (nginx) sends `no-cache` for `/index.html`, for `/__arcade/`
  (the HOME overlay), and caches only the content-hashed `/assets/*` forever.
  See the `location` blocks in `hub/Dockerfile` in the home-arcade repo.
- A **multiplayer** game's Node static handler does the same: `index.html` →
  `no-cache`, hashed `/assets/*` → `immutable`. See `serveIndex()` and the
  `cacheControl` choice in `necrobyte-rivals/server/index.ts` in the
  `terrabyte-arcade-games` repo.

`no-cache` does **not** mean "never store" — it means "always re-check with the
server before reusing." So the *first* request after a deploy revalidates and
pulls the new file. The catch: a page already open in your tab, or a response
your browser grabbed moments ago, can still be the old one until you force it.

**Fix (your browser):** hard-refresh to bypass the local cache.

| OS / Browser | Hard refresh |
|---|---|
| Windows / Linux (Chrome, Edge, Firefox) | `Ctrl + Shift + R` |
| macOS (Chrome, Firefox) | `Cmd + Shift + R` |
| macOS (Safari) | `Cmd + Option + R` |

If even that won't budge, open DevTools (`F12`) → **Network** tab → check
**Disable cache** (only applies while DevTools is open), then refresh.

**Fix (confirm the server actually has the new bytes).** A hard refresh won't
help if the *container* is still running the old build. Rebuild and verify:

```bash
cd ~/arcade
docker compose up -d --build your-game     # rebuild + restart just this game
docker ps                                   # confirm it shows a fresh "Up" time
```

If you only synced files but didn't rebuild, the running container still has the
old `dist/`. The `--build` flag is what bakes the new files in. (Deploy details:
the arcade owner[`the owner deploy step`](./the owner deploy step)apos;s deploy step.)

**Sanity check the headers** without a browser at all:

```bash
# From the mini PC — talks to Caddy directly, bypassing the edge + your browser cache
curl -sI -H "Host: your-game.terrabyte.vip" http://localhost/ | grep -i cache-control
# Expect: cache-control: no-cache
```

---

## Symptom: the game loads but the HOME menu never appears

**What you see:** your game renders and plays, but there's no floating house
button in the bottom-left corner, and pressing Esc (on a game built to use it)
does nothing arcade-related. The shared Wii **HOME overlay** is simply absent.

**Background — what the overlay is.** Every game loads one shared script,
`/__arcade/home.js`, served from the **hub** container. It injects the floating
HOME button and the Wii-style HOME menu (Resume / Wii Menu / Reset) on top of
your game. Two independent pieces have to be in place for it to show up:

1. **Your `index.html` must request the script.**
2. **Caddy must route `/__arcade/*` to the hub** so that request succeeds.

If the overlay is missing, exactly one of those is wrong. Open DevTools (`F12`)
→ **Network** tab → reload → look for `home.js`:

- **`home.js` is not in the list at all →** cause #1: the script tag is missing.
- **`home.js` is there but red / 404 / 502 →** cause #2: Caddy isn't proxying
  `/__arcade/*`.

### Cause #1 — the script tag is missing from your served HTML

Your built `index.html` must contain this line (typically just before
`</body>`):

```html
<script src="/__arcade/home.js" defer></script>
```

Two traps to check:

- **It's in your source but not in the *built* HTML.** Confirm what the
  container actually serves, not what's in your editor:

  ```bash
  curl -s -H "Host: your-game.terrabyte.vip" http://localhost/ | grep __arcade
  # Expect a line containing: src="/__arcade/home.js"
  ```

  If your source has it but this `curl` doesn't, your build step dropped it —
  check that the tag lives in the HTML your bundler actually emits (e.g. the
  Vite entry `index.html`, not a stray copy).

- **`defer` matters.** Without `defer` the overlay can try to attach before
  `<body>` exists. Keep `defer`. (The script also self-guards against running
  twice, so a duplicate tag is harmless — but a *missing* one is fatal.)

See the overlay's own contract header in `hub/public/__arcade/home.js` (in the
home-arcade repo) for the full list of what it injects.

### Cause #2 — the Caddy game block is missing `import arcade_home`

Even with the script tag, the browser's request for `/__arcade/home.js` has to
reach the hub. Caddy does that via a reusable snippet. Your game's block in
`config/Caddyfile` **must** start with `import arcade_home`:

```caddyfile
your-game.terrabyte.vip:80 {
    import arcade_home          # ← REQUIRED: routes /__arcade/* to the hub
    reverse_proxy your-game:3000
}
```

That `import` expands to the shared snippet defined near the top of the
Caddyfile, which proxies `/__arcade/*` to `hub:3000`:

```caddyfile
(arcade_home) {
    handle /__arcade/* {
        reverse_proxy hub:3000
    }
}
```

Without the `import`, the `/__arcade/home.js` request falls through to your
game's container, which has no such file — so the overlay never loads.

**Fix:** add `import arcade_home` to the block, sync the Caddyfile, then reload
Caddy (a reload is only needed when the Caddyfile changed):

```bash
cd ~/arcade
docker exec caddy caddy reload --config /etc/caddy/Caddyfile
```

If Caddy refuses to reload, it'll tell you why (usually a brace/typo). See
[Caddy won't reload](#symptom-caddy-wont-reload-or-keeps-restarting) below.

> The hub's own block does **not** need `import arcade_home` — the hub serves
> `/__arcade/` natively. Only **game** blocks need the import.

---

## Symptom: Esc opens the arcade HOME menu instead of the game's pause menu

**What you see:** your game has its own pause/menu screen, you press Esc, and the
**arcade** HOME overlay (Resume / Wii Menu / Reset) pops instead of your menu.

**This is the intended behavior now.** As of the 2026-06 rule, **`Esc` is always
the Wii HOME menu** on every game — the overlay consumes it in the capture phase,
so your game never sees `Esc`. There is no opt-out (the old `data-esc="off"` is
retired).

**Fix — move your menu to `M`:**

```js
window.addEventListener("keydown", (e) => {
  if (e.key === "m" || e.key === "M") openMyGameMenu();   // not Esc
});
```

`M` reaches your game normally while the overlay is closed; while the overlay is
open it (and every other key) is swallowed, so the two menus never stack. If you're
porting an older game, also delete any `data-esc="off"` from the script tag — it
does nothing now. Details in **[02 — The Wii HOME Menu](./02-wii-home-menu.md)**.

> Want pause-menu items *inside* the arcade overlay instead of running your own?
> The overlay exposes `window.__arcadeHome.registerGameMenu({ items: [...] })` —
> see the v2 API in that same header. That's an alternative to a separate
> in-game menu, not a fix for this symptom.

---

## Symptom: multiplayer works on my machine but not for remote friends

**What you see:** you play fine locally (often `localhost`), but a friend opening
`https://your-game.terrabyte.vip` sees the game load and then fail to connect —
no opponents, a "connecting…" state that never resolves, or an immediate error.

**Likely cause #1 (the usual one): the client built its WebSocket URL wrong.**
This is the single most common multiplayer bug. If the client hardcodes
`ws://localhost:3000` or a LAN IP like `ws://192.168.x.x:3000`, it works on
your machine and is meaningless on anyone else's. The edge is also **HTTPS-only**,
so a plain `ws://` URL is blocked by the browser as mixed/insecure content on an
`https://` page regardless.

**The rule:** derive the WebSocket URL from the page's own location, and use
`wss://` whenever the page is `https://`. This is exactly what four-ponq does
(`necrobyte-rivals/src/net/client.ts` in the `terrabyte-arcade-games` repo):

```js
const proto = location.protocol === "https:" ? "wss" : "ws";
const url = `${proto}://${location.host}/ws`;
const ws = new WebSocket(url);
```

Because it's built from `location`, the same code Just Works in all three places:

| Where it runs | `location.host` | Resulting URL |
|---|---|---|
| Local dev over http | `localhost:5173` | `ws://localhost:5173/ws` |
| Mini PC, direct http | `localhost` | `ws://localhost/ws` |
| Public, through the edge | `your-game.terrabyte.vip` | `wss://your-game.terrabyte.vip/ws` |

**How to confirm what the client is actually doing:** DevTools (`F12`) →
**Network** tab → filter **WS** → reload. You'll see the exact URL it tried. If
it shows `ws://localhost...` on a public page, that's your bug. Fix the client to
derive from `location`, rebuild, redeploy.

> You do **not** need any special Caddy or Cloudflare config for WebSockets — the
> *same* `reverse_proxy your-game:3000` block passes the upgrade through
> transparently. See
> [`04-multiplayer-blueprint.md`](./04-multiplayer-blueprint.md).

**Likely cause #2: a coordinate-size mismatch (gameplay looks wrong, not
disconnected).** If friends *connect* but the ball/paddles render in the wrong
places, the server and client disagree on the canonical arena size. The
authoritative server simulates in one fixed arena size; each client remaps that
to its own viewport. four-ponq uses **960×640** as that contract — both ends must
agree on the same number. If you changed the client's canvas size, make sure the
remap still targets the server's canonical size, not the new viewport. (Pattern
detail: [`04-multiplayer-blueprint.md`](./04-multiplayer-blueprint.md#f-the-coordinate-contract).)

---

## Symptom: the WebSocket connection is refused right at the edge

**What you see:** the client uses a correct `wss://your-game.terrabyte.vip/ws`
URL (you verified it in the Network tab), the page itself loads fine behind the
Google login — but the `/ws` upgrade fails at Cloudflare with a 401/403 or a
redirect to the login page instead of a `101 Switching Protocols`.

**Cause:** Cloudflare **Access** (the Google sign-in wall) is gating every path
on the domain, including `/ws`. For a normal, already-logged-in browser this is a
non-issue — the Access cookie set when the friend logged in rides along on the
WebSocket upgrade, so `/ws` is allowed automatically. You'll usually only hit
this if a client connects from a context that *doesn't* carry the Access cookie
(e.g. a non-browser client, or some unusual cross-origin setup).

**Fix:** add a Cloudflare Access policy that **bypasses** the login **only** for
the `/ws` path of that one game, leaving the rest of the game login-gated. Two
ways to scope it:

- **Bypass policy** scoped to the path `your-game.terrabyte.vip/ws` — anyone can
  open the socket, but the page that loads it is still behind Google login.
- **Service token** policy on `/ws` — the client must present a token header;
  stricter, but only needed if you don't want an open socket path.

You do this in the **Zero Trust dashboard → Access → Applications**, editing the
"Terrabyte Arcade" app (or adding a narrowly-scoped app for the `/ws` path). The
existing allow policy and app are described in the project's CLAUDE.md.

> Keep the bypass **path-scoped**. Never bypass Access for the whole domain just
> to make a socket connect — that removes the login wall from the entire game.

---

## Symptom: the container exits immediately / crash-loops

**What you see:** `docker ps` shows your game as `Restarting` (it keeps dying and
the `restart: unless-stopped` policy keeps reviving it), or it's simply not in
the list. The public URL returns a 502.

**First move — always — read the logs:**

```bash
docker logs your-game            # last lines are the death rattle
docker logs --tail 50 your-game  # if it's spamming, just the tail
```

The last few lines before each exit tell you the cause. The common ones:

### Cause A — the server binds `localhost`/`127.0.0.1` instead of `0.0.0.0`

A server that listens on `127.0.0.1:3000` is only reachable from *inside its own
container* — Caddy, which lives in a different container on the docker network,
can't reach it, and the container may appear "up" but unreachable (502). Bind to
**all interfaces**:

```js
const PORT = Number(process.env.PORT) || 3000;
const HOST = "0.0.0.0";                 // ← not "localhost", not "127.0.0.1"
server.listen(PORT, HOST, () => { /* ... */ });
```

This is exactly how four-ponq does it — see the `HOST = "0.0.0.0"` constant and
the `server.listen(PORT, HOST, …)` call in `necrobyte-rivals/server/index.ts`
(in the `terrabyte-arcade-games` repo). The container must also `EXPOSE 3000`.

> Strictly, a wrong bind address usually yields a *reachability* failure (502),
> not a crash-loop — but it's the first thing to rule out when "the container is
> up but nothing works," so check it alongside the crash causes below.

### Cause B — ESM vs CommonJS entry mismatch

Node has two module systems, and mixing them crashes the process at startup with
errors like `Cannot use import statement outside a module`,
`require is not defined in ES module scope`, or `ERR_REQUIRE_ESM`.

This bites multiplayer games because the **client** bundle wants ESM
(`"type": "module"` in `package.json`) while the **compiled server** is easiest
to run as CommonJS. four-ponq solves it cleanly: the package is
`"type": "module"`, but the server build writes a tiny
`dist-server/package.json` containing `{"type":"commonjs"}`, which tells Node to
run *that folder's* output as CommonJS even though the parent package is ESM.
See the `build:server` script in `necrobyte-rivals/package.json` and the note in
`necrobyte-rivals/Dockerfile` (both in the `terrabyte-arcade-games` repo).

If you see one of those errors:

- Confirm your `CMD` runs the **compiled** entry, not a `.ts` source file:
  `CMD ["node", "dist-server/server/index.js"]`.
- If the package is `"type": "module"` but the server is compiled to CJS, make
  sure the CJS marker (`{"type":"commonjs"}`) lands next to the compiled output.
- Don't mix `import` and `require` in the same file.

### Cause C — a missing build artifact or dependency

`Cannot find module './room'`, `MODULE_NOT_FOUND`, or `dist/index.html not
found` means the build didn't produce what the runtime expects, or a multi-stage
`COPY` missed a folder. Rebuild from clean to rule out a stale layer:

```bash
cd ~/arcade
docker compose build --no-cache your-game
docker compose up -d your-game
docker logs your-game
```

Also confirm runtime deps (like `ws`) are in `dependencies`, **not**
`devDependencies` — a production install (`npm ci --omit=dev`) drops devDeps, so
a runtime import of a devDep fails only *in the container*, never on your laptop.

### Cause D — a privileged port

Binding to a port below 1024 (e.g. 80) inside the container needs root and is
needless here. Always serve on **3000**. Caddy reaches it over the docker
network; nothing is published to the host.

---

## Symptom: a Cloudflare error page (502 / 1033 / 521 / 522 / 1016)

**What you see:** a Cloudflare-branded error page (not your game), with a numeric
code. This means the request reached Cloudflare but couldn't complete the trip
home. Decode the number:

| Code | Means | First thing to check |
|---|---|---|
| **1033** | No tunnel registered at the edge | `sudo systemctl status cloudflared` — is the tunnel service running? |
| **502** | Tunnel is up, but the backend (Caddy) didn't answer | `docker ps` — is `caddy` up? Then `docker ps` for your game |
| **521** | Origin (Caddy) is down / refusing | Caddy isn't listening on `localhost:80`; `docker logs caddy` |
| **522** | Connection timed out | Caddy or the container is up but slow/hung; check `docker logs caddy` |
| **1016** | Origin DNS error | The Public Hostname's URL in the Cloudflare dashboard is wrong |

**Diagnose outside-in.** A 1033 is a *tunnel* problem; a 502 is usually a
*container* problem. The decision tree:

```bash
# 1. Is the tunnel alive? (1033 lives here)
sudo systemctl status cloudflared
sudo journalctl -u cloudflared -n 50      # recent tunnel logs

# 2. Is Caddy alive? (502/521 live here)
docker ps                                 # caddy should be "Up"
docker logs caddy

# 3. Is YOUR game alive? (a 502 for one game but not others lives here)
docker ps                                 # your-game should be "Up", not "Restarting"
docker logs your-game
```

**If only one game 502s** while others work, the tunnel and Caddy are fine — the
problem is that game's container (jump to
[the crash-loop section](#symptom-the-container-exits-immediately--crash-loops)).
**If everything 502s**, suspect Caddy or the tunnel.

**Brand-new game also needs its public plumbing.** A game that works locally
(`curl` against Caddy returns 200) but errors at the public URL is usually
missing its Cloudflare wiring: a **tunnel ingress entry** *and* a **proxied DNS
CNAME** for `your-game.terrabyte.vip`. Both are per-game one-time additions —
see the new-game recipe in the project's CLAUDE.md (in the home-arcade repo) and
the arcade owner[`the owner deploy step`](./the owner deploy step)apos;s deploy step step 4.
A `DNS_PROBE_FINISHED_NXDOMAIN` in the browser (rather than a Cloudflare page)
means the DNS record is missing or hasn't propagated — give it ~60 seconds, then
re-check.

---

## Symptom: Caddy won't reload, or keeps restarting

**What you see:** `docker exec caddy caddy reload …` errors out, or `docker ps`
shows `caddy` restarting. Since Caddy fronts **every** game, a broken Caddyfile
takes the whole arcade down — so this is worth fixing fast.

**Cause:** almost always a Caddyfile syntax error. Caddy is strict about braces
and block structure. The usual offenders when adding a game:

- A missing or extra `}` somewhere in your new block.
- `import arcade_home` placed *outside* a site block.
- A duplicate site block for the same hostname.

**Fix:** validate before you reload — Caddy can check the file without applying
it:

```bash
docker exec caddy caddy validate --config /etc/caddy/Caddyfile
# Prints exactly which line/brace is wrong if anything is off.
```

Once it validates clean:

```bash
docker exec caddy caddy reload --config /etc/caddy/Caddyfile
```

If Caddy is in a restart loop and `exec` won't attach, read why it's dying:

```bash
docker logs caddy
docker compose restart caddy     # after you've fixed the Caddyfile and synced it
```

> A **reload** is only needed when the *Caddyfile* changed. Rebuilding or
> restarting a game container does **not** require touching Caddy.

---

## Symptom: everything is sluggish, laggy, or randomly disconnecting

**What you see:** games feel slow, inputs lag, the multiplayer ball stutters, or
containers occasionally restart under load.

**Cause:** you're up against the mini PC's real limits. The binding constraints
on this box are the **2-core CPU** and the **slow 7200rpm HDD** — *not* RAM
(there's ~12 GB). Too many busy containers, or a disk-thrashing build, will make
everything feel bad.

**Diagnose with `docker stats`** (live; `Ctrl+C` to exit):

```bash
docker stats
```

Read the columns:

- **CPU %** — with only 2 cores, total CPU caps around ~200%. If your game (and
  its server-side bots, for multiplayer) is pinning a core, you're CPU-bound.
  Lighten the tick rate / bot count, or run fewer games at once.
- **MEM USAGE / LIMIT** — each game has a `mem_limit` in
  `config/docker-compose.yml`. A container sitting *at* its limit will get its
  memory squeezed (and can be OOM-killed → restart loop). Either raise that one
  game's `mem_limit` or fix a leak — don't remove the limit entirely (that lets
  one game starve the others).

**Disk thrash.** The HDD is the slowest part of the system. A `docker build`,
`docker pull`, or `docker compose up --build` will make the whole box feel
sluggish *while it runs* — that's expected on spinning rust, not a bug. It
settles once the build finishes. (An SSD upgrade is the single biggest available
win here.)

**Tunnel hiccups** look like disconnects too. Rule them out:

```bash
sudo journalctl -u cloudflared -n 100 | grep -i "connection\|retry\|lost"
```

**Keep it lean (prevention).** This is why the blueprints insist on:

- **Alpine, multi-stage images** — a `node:20-alpine` runtime, not `node:20`.
- **A `mem_limit` per game** in compose.
- **In-memory state only** — no database, no disk writes per frame (which would
  hammer the HDD).
- **3–4 simultaneous games max** at this hardware tier.

See [`01-the-game-contract.md`](./01-the-game-contract.md) and
[`04-multiplayer-blueprint.md`](./04-multiplayer-blueprint.md#i-resource-budget-on-the-2-core-host)
for the image and resource conventions.

---

## Symptom: a friend can't get past the Google login

**What you see:** your friend opens `https://your-game.terrabyte.vip`, lands on
the Google sign-in, signs in with their Google account — and gets **denied**
(an Access "you don't have permission" page), instead of reaching the game.

**Cause:** their Google email isn't on the Cloudflare **Access allow policy**.
The arcade isn't public — it's gated to an explicit allowlist of emails. Anyone
not on the list is correctly turned away after they authenticate. (Note: this is
about *permission*, not the WebSocket-at-the-edge problem above — that one is
about a path bypass, this one is about *who is allowed in at all*.)

**Fix — the owner adds their email (this is a one-place change):**

1. Go to the **Cloudflare Zero Trust dashboard** → **Access** → **Applications**.
2. Open the **"Terrabyte Arcade"** application.
3. Open its allow policy — **"Allowlist - owner + friends"**.
4. Add the friend's Google email to the policy's **Include → Emails** list.
5. Save. The friend signs in again — they're now allowed.

**Why one place covers everything:** that single policy is attached to the Access
app whose hostnames are **both** `*.terrabyte.vip` (the wildcard, covering every
`<game>.terrabyte.vip`) **and** the apex `terrabyte.vip` (the hub). So adding an
email there grants the friend the hub **and every game at once** — you never edit
this per game. (The exact app/policy names and the wildcard-doesn't-cover-apex
gotcha are documented in the project's CLAUDE.md, in the home-arcade repo.)

> Make sure the friend signs in with the **exact** Google account whose address
> you added. A common false alarm is adding `name@gmail.com` while they sign in
> with a different Google account (e.g. a Workspace address).

---

## When you're stuck: the outside-in restart ladder

If you can't pin the layer, restart from the edge inward, one rung at a time, and
note which rung fixes it — that *tells you* where the fault was.

```bash
cd ~/arcade

# 1. Just this game
docker compose restart your-game

# 2. All containers
docker compose restart

# 3. Tear down and bring back up
docker compose down && docker compose up -d

# 4. Docker itself
sudo systemctl restart docker && docker compose up -d

# 5. The tunnel
sudo systemctl restart cloudflared

# 6. Last resort: reboot the mini PC
sudo reboot
```

If a **rung 1** restart "fixes" it, don't celebrate — dig into
`docker logs your-game` to find *why* it died. Restart-as-fix masks a real bug
(a memory leak, an unhandled crash). For deeper operational issues (SSH, reboots,
disk-full, "what changed three days ago"), see `docs/troubleshooting.md` in the
home-arcade repo.

---

## Quick symptom index

| Symptom | Jump to |
|---|---|
| Old version after deploy | [Browser cache](#symptom-the-browser-shows-an-old-version-after-i-deploy) |
| No HOME menu / no house button | [Overlay missing](#symptom-the-game-loads-but-the-home-menu-never-appears) |
| Esc opens arcade menu, not game menu | [intended — bind your menu to M](#symptom-esc-opens-the-arcade-home-menu-instead-of-the-games-pause-menu) |
| Multiplayer fine locally, broken for friends | [`wss://` from location](#symptom-multiplayer-works-on-my-machine-but-not-for-remote-friends) |
| `/ws` refused at the edge | [Access bypass on /ws](#symptom-the-websocket-connection-is-refused-right-at-the-edge) |
| Container exits / crash-loops | [Crash-loop causes](#symptom-the-container-exits-immediately--crash-loops) |
| Cloudflare 502 / 1033 / 521 | [Cloudflare error pages](#symptom-a-cloudflare-error-page-502--1033--521--522--1016) |
| Caddy won't reload / restarting | [Caddyfile syntax](#symptom-caddy-wont-reload-or-keeps-restarting) |
| Laggy / sluggish / disconnects | [Hardware limits](#symptom-everything-is-sluggish-laggy-or-randomly-disconnecting) |
| Friend denied after Google login | [Access allowlist](#symptom-a-friend-cant-get-past-the-google-login) |

---

**Related blueprint docs:** [`00-START-HERE.md`](./00-START-HERE.md) ·
[`01-the-game-contract.md`](./01-the-game-contract.md) ·
[`02-wii-home-menu.md`](./02-wii-home-menu.md) ·
the arcade owner[`the owner deploy step`](./the owner deploy step)apos;s deploy step ·
[`04-multiplayer-blueprint.md`](./04-multiplayer-blueprint.md). **Related ops
doc:** `docs/troubleshooting.md` (in the home-arcade repo).
