# 07 — Player Data & Persistence

> How a game remembers things: the player's **name** (so it matches across the
> arcade) and a durable **per-account save** (progression, currency, unlocks)
> that follows the player across browsers and devices — without your game
> container ever touching a database or a disk.

**Read first:** [01 — The Game Contract](./01-the-game-contract.md) (rule 5 says
your container stays stateless — this doc is *how* you persist anyway).

---

## The mental model

Hard rule 5 still holds: **your game container keeps no disk state.** A
`docker compose restart <your-game>` must bring it back working with empty rooms.

So where does a save go? The arcade runs **one shared backend container,
`arcade-api`**, that owns the only data volume. Your game talks to it
**same-origin** over `/api/*` — Caddy proxies `/api/*` on every game subdomain to
`arcade-api` (the same `import arcade_home` line that gives you the HOME overlay
also wires `/api/*`). You never run a database; you `fetch()` a tiny HTTP API.

```
your game (browser)
   │  fetch("/api/profile")  /  fetch("/api/character", {method:"POST", ...})
   ▼
Caddy  ──(same-origin, carries the Cloudflare Access cookie + email header)──►
   ▼
arcade-api container  ──►  /data volume   (profiles.json · characters.json)
```

Two things live there, and they are different:

| | **Profile** (`/api/profile`) | **Per-account save** (`/api/character`) |
|---|---|---|
| What | The player's hub-chosen **display name** + avatar + theme | A durable JSON **save blob** your game defines (progression, currency, unlocks) |
| Who writes it | The **hub** (when the player edits their profile) | **Your game** |
| Your game does | **Reads** it, to show the same name everywhere | **Reads** on load, **writes** on meaningful change |
| Lives | One record per player | One blob per player, shaped however your game wants |

---

## Identity: who is "this player"?

You never invent or trust a user id. Every request to the arcade has already
passed the **Cloudflare Access** (Google sign-in) wall, and Cloudflare injects a
**verified** header — `Cf-Access-Authenticated-User-Email` — that rides through
the tunnel to `arcade-api`. The backend keys every record by that email.

The payoff: **same Google account = same save, on any browser or device.** The
player's laptop and phone hit the same key automatically. Your game sends *no*
identity at all — the edge proves it. (In local dev there's no Access wall, so a
client-supplied `clientId` is the fallback key; in production the email always
wins and the `clientId` is ignored, so it can't be spoofed.)

This is exactly why this is "more robust" than `localStorage`: `localStorage` is
**per-browser** (clear your cache or switch devices and it's gone), while the
arcade store is **per-identity and durable**.

---

## Reading the player's name (every game should do this)

The simplest, highest-value use: adopt the name the player picked in the hub, so
"Tate" is "Tate" in every game instead of a random guest name.

```js
// On boot, same-origin — Caddy routes /api/profile to arcade-api for you.
async function adoptArcadeName(fallback) {
  try {
    const res = await fetch("/api/profile", { cache: "no-store" });
    if (!res.ok) return fallback;
    const { displayName } = await res.json();   // { displayName, avatarId, themeId }
    return (typeof displayName === "string" && displayName.trim()) || fallback;
  } catch {
    return fallback;   // offline / backend down — never block the game
  }
}
```

**Worked reference:** four-ponq does exactly this in
`games/four-ponq/src/main.ts` (`adoptArcadeProfileName`) — it pulls the hub name
on connect and uses it as the player's paddle name. Read-only; a game never
writes `/api/profile` (the hub owns that).

---

## Durable saves (`/api/character`)

For anything the player should *keep* — characters, XP/levels, unlocked content,
soft currency — POST a JSON "save blob" you design. The backend is a **dumb
durable key-value store**: it stores whatever blob you give it under a key that
combines **the player's identity and your game** (`email:tate::your-game-id`), so
each game has its own isolated slot and you never collide with another game's
save. You don't pass a game id — it's read from your subdomain automatically
(`necrobyte-rivals.terrabyte.vip` → `necrobyte-rivals`; an explicit `gameId` field
overrides it for local testing). The only rules it enforces on the blob are
structural:

- The blob must be a **plain object** (not an array, not a primitive).
- It must carry **`v: 1`** (a schema version, so you can migrate the shape later).
- Serialized, it must be **under ~24 KB** (the HTTP body cap for this route is
  32 KB; keep blobs lean — store ids and counts, not rendered state).

### The endpoints

```
GET  /api/profile            -> { displayName, avatarId, themeId }   (the hub name)
GET  /api/character          -> { account: <your blob> | null }
POST /api/character          -> body { account: <your blob>, clientId? }
                                returns { ok: true, account } or 400 on a bad/oversize blob
```

### The pattern (load on boot, save on change)

```js
const VERSION = 1;

async function loadAccount(defaults) {
  try {
    const res = await fetch("/api/character", { cache: "no-store" });
    const { account } = await res.json();
    return account && account.v === VERSION ? account : migrate(account) ?? defaults;
  } catch {
    return defaults;          // first run / offline
  }
}

let saveTimer;
function queueSave(account) {
  clearTimeout(saveTimer);    // debounce — don't POST on every XP tick
  saveTimer = setTimeout(() => {
    fetch("/api/character", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ v: VERSION, account }),   // <-- v:1 is required
      keepalive: true,        // still flushes if the tab is closing
    }).catch(() => {});       // best-effort; the in-memory copy is the source of truth
  }, 1500);
}
```

Writes are **last-write-wins per identity**, and `arcade-api` writes the volume
**atomically** (temp file + rename) so a crash mid-save can't corrupt other
players' data. Restarting `arcade-api` (or any game) never loses a save.

---

## Anti-cheat: who validates the save?

This is the one judgment call. `arcade-api` deliberately does **not** understand
your game — it won't stop a tampered blob that claims `glory: 999999`. So decide:

- **Casual / single-player progression** (necrobyte's tower unlocks, a cosmetic
  vault): it's the player's *own* save. Trusting the client blob is fine — the
  worst case is someone cheats their own solo numbers. Simplest path.
- **Competitive / shared-economy** (anything where your save affects *other*
  players — ranked currency, PvP power): **the game's authoritative server must
  re-derive the value** from events it actually saw, and refuse to trust a blob
  the client just asserts. The flow: client loads its blob → uses it to render →
  but the *server* recomputes earned currency from the match it ran, and that's
  what gets written back. Treat the stored blob as a cache, not as truth.

If you're not sure, you're probably casual — start by trusting the client and
tighten only if a value becomes competitively meaningful.

---

## `localStorage` vs the durable store — which to use

| Use `localStorage` (per-browser) when… | Use `/api/character` (per-identity) when… |
|---|---|
| Settings, last-used options, a local high score | Progression that should survive a cache-clear or a new device |
| You want zero network dependency | The save *is* the point of playing (RPG-ish meta-loop) |
| Prototyping fast | Two friends on the same PC must keep **separate** accounts |

You can also do **both**: `localStorage` as an instant local cache, the durable
store as the source of truth synced on load/save. The data *shape* is identical —
migrating a `localStorage` game to durable saves is just swapping the read/write
calls, not redesigning the model.

> **Current state (2026-06-12), so you know the real baseline:** four-ponq reads
> `/api/profile` for the name. The progression games — gauntlet (characters /
> vault / glory) and necrobyte-rivals (`src/net/account.ts`: XP / levels / tower
> mastery) — and terrabyte-sports' avatars are **still on `localStorage`** and
> are the migration candidates. Their data models (see those files) are good
> worked examples of *what* a save blob holds; this doc is *where* it should live.

---

## Gotchas

- **Same-origin only.** `fetch("/api/character")` works because Caddy routes
  `/api/*` on your subdomain to `arcade-api`. Don't hardcode the apex or a port —
  relative `/api/...` is correct everywhere.
- **The email can be absent in local dev** (no Access wall). Your fetch still
  works; it just keys by the dev `clientId`. Don't *require* the email client-side.
- **Keep blobs small.** Store ids + counts, not derived/rendered data. ~24 KB is
  the ceiling, but small is fast on the mini PC's slow disk.
- **Never store secrets** in a save blob — every record is readable by its owner
  and by the arcade owner's feedback/debug tooling.
- **Don't add a DB to your container.** That breaks rule 5. The arcade-api volume
  is the *only* sanctioned disk; your game stays stateless and restart-safe.

---

## Checklist (add to your pre-ship list if your game persists anything)

```
- [ ] Reads /api/profile on boot and adopts the hub display name (every game)
- [ ] Save blob carries v:1 and stays under ~24 KB serialized
- [ ] Loads on boot (GET /api/character), saves debounced on meaningful change
- [ ] Fetch failures are non-fatal — the game plays offline, never blocks on the API
- [ ] Decided trust model: casual (trust client blob) vs competitive (server re-derives)
- [ ] No database / disk inside the game container (durable data goes through arcade-api)
```
