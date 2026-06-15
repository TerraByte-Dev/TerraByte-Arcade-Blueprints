# 06 — The Session Layer (presence, spectate-then-join, ready-up)

> **What this is.** The universal player-flow recipe that makes a multiplayer
> arcade game feel like a party console instead of a raw socket: the hub shows
> **who's online** per game, newcomers **spectate a live match** and press a
> button to **jump in** (a bot hands over its paddle), and matches restart
> through an **all-ready 3-2-1 countdown** instead of someone yanking everyone
> into a game. Built and verified on four-ponq; designed to generalize to any
> game — party games, PvP, even turn-based games like chess.

This layer sits ON TOP of the multiplayer blueprint
([04-multiplayer-blueprint.md](./04-multiplayer-blueprint.md)). Read that
first — the session layer assumes you already have the authoritative server,
the `/ws` endpoint, snapshots, and bot fill.

---

## The flow, end to end

```
  Wii hub (terrabyte.vip)
  ┌──────────────────────────┐
  │  [ Four Ponq ]           │   The tile shows a live badge:
  │   "2 online · in match"  │   humans + state, polled every ~10s.
  └────────────┬─────────────┘
               │ click
               ▼
  Game page — match already running?
  ┌───────────────────────────────────────────┐
  │  YES → you connect as a SPECTATOR          │
  │  "LIVE — watching · press Space to jump in"│
  │   Space → "Joining at next serve…"         │
  │   next serve → a bot's paddle becomes YOURS│
  │                                            │
  │  NO  → you take a seat on the READY screen │
  └────────────────────┬───────────────────────┘
                       ▼
  READY screen (lobby, or after a match ends)
  ┌───────────────────────────────────────────┐
  │  P1 Tate   READY        P3 BOT             │
  │  P2 Alex   not ready    P4 BOT             │
  │            [ Ready (Space) ]               │
  │  all connected humans ready → 3 · 2 · 1 →  │
  │  match starts (bots fill the empty seats)  │
  └────────────────────────────────────────────┘
```

Solo play stays frictionless: one human + bots means **your** Ready alone
triggers the countdown. A friend group gets the deliberate "we're all in"
moment. Same system, no special cases in the UX.

---

## 1. Presence — the hub's "N online" badge

**The contract:** every multiplayer game serves `GET /presence` (same origin
as the game, HTTP, `Cache-Control: no-cache`) returning:

```ts
interface PresenceInfo {
  id: string;        // the game's kebab-case id, e.g. "four-ponq"
  humans: number;    // connected SEATED humans (spectators don't count)
  bots: number;      // bot-driven seats, only while a match is playing
  mode: "lobby" | "countdown" | "playing" | "matchOver";
  joinable: boolean; // could a newcomer get a seat (now or at next serve)?
}
```

**How the hub reaches it without CORS or login weirdness:** the hub page
polls `/presence/<game-id>` on its OWN origin, and Caddy rewrites that to the
game container. In the `terrabyte.vip:80` block (one `handle` per game, above
the hub fallback):

```caddyfile
handle /presence/four-ponq {
    rewrite * /presence
    reverse_proxy four-ponq:3000
}
handle {
    reverse_proxy hub:3000
}
```

Because the request is same-origin, the Cloudflare Access login cookie rides
along automatically — no CORS headers, no second sign-in, nothing to
configure in Cloudflare.

**Hub behavior (already built — new games only add the Caddy handle):** the
hub polls every manifest game every ~10s while the tab is visible, renders
"`2 online · in match`" / "`1 in lobby`" on the channel tile, and shows **no
badge** when `humans` is 0 *or the fetch fails* — so static games (which
don't serve `/presence` at all) are naturally unaffected. Opting a new game
in = implement `/presence` + add the one Caddy `handle`.

## 2. Spectate, then "Jump in?"

**Server side:**

- A client that says `hello` while a match is `playing` (or counting down)
  is seated as a **spectator**: `welcome.slot === -1`, but it still receives
  `room` and `snap` broadcasts, so it renders the live match.
- A spectator sends `{ t: "join" }`:
  - On a ready screen (lobby / matchOver): seat immediately → `{ t: "seated", slot }`.
  - Mid-match: reply `{ t: "joinPending", reason: "nextServe" }`, queue FIFO,
    and at the **next serve boundary** (the post-goal re-serve — the natural
    pause in play) hand them a live bot's seat → `seated`. No paddle ever
    teleports mid-rally, and the new player starts clean at a serve.
  - All four seats human (counting promised seats)? → `{ t: "error", code: "roomFull" }`.

**Client side:** spectators render everything from snapshot interpolation (no
prediction — you have no paddle yet), with a slim banner:
`LIVE — watching · press Space to jump in` → Space →
`Joining at next serve…` → on `seated`, the banner clears and your new paddle
pulses so you instantly know which one is yours.

**Why "next serve" and not instantly:** a bot's paddle changing brains
mid-rally feels like a glitch to everyone else. Joining at a round boundary
reads as intentional — the arcade version of stepping onto the court between
points. (Per-game policy can differ — see §4.)

## 3. The ready-up loop

- After a match (`matchOver`) — and in a fresh lobby — every seated human has
  a `ready` flag (`PlayerView.ready`), toggled by `{ t: "ready", on }`.
  (`{ t: "start" }` survives as a legacy alias for `ready: true`.)
- When **all connected seated humans** are ready (minimum one), the server
  enters `mode: "countdown"` and broadcasts `room.countdown = 3, 2, 1` at 1s
  intervals (plus `event kind:"countdownTick"` for the beep), then resets the
  match and goes to `playing` with ready flags cleared.
- Any un-ready or a seated human disconnecting **cancels the countdown** back
  to the ready screen. (If everyone remaining is still ready, a fresh
  countdown re-arms automatically — no stuck lobbies.)
- Bots never "ready"; they just fill whatever seats are empty when the
  countdown ends.

## 4. Policy knobs — party game vs PvP vs chess

The session layer is universal; what varies per game is **policy**, decided
in the game's server:

| Knob | Party game (four-ponq) | Chess-like | Notes |
|---|---|---|---|
| Hot-join mid-match | ✅ at next serve | ❌ queue for next game | chess has no bot seat to hand over mid-game |
| Bot fill | ✅ | optional (an AI seat) | empty seats during play |
| Min humans to start | 1 | 2 | ready-gating threshold |
| Spectators | ✅ | ✅ | always cheap — they're just broadcast receivers |
| Ready-up between games | ✅ all-ready + 3-2-1 | ✅ both-ready | same mechanism, different N |

A turn-based game still uses the same wire shape — `snap` just carries a
board state at a much lower rate, and "next serve" becomes "next game".

## 5. Implementation checklist for a new multiplayer game

1. Build the game per [04-multiplayer-blueprint.md](./04-multiplayer-blueprint.md)
   (pure sim, authoritative server, `/ws`, snapshots, bot fill).
2. Add the session states to your Room: `lobby / countdown / playing /
   matchOver`, spectator connections, a FIFO join queue flushed at your
   game's natural round boundary, and the all-ready countdown.
3. Extend your protocol with: `join`, `ready`, `joinPending`, `seated`,
   `PlayerView.ready`, `room.countdown` (copy the shapes from the worked examples'
   `shared/protocol.ts` — see `terrabyte-sports/` in the `terrabyte-arcade-games` repo).
4. Serve `GET /presence` (the `PresenceInfo` shape above, `no-cache`).
5. Add the one-line Caddy `handle /presence/<id>` to the hub's site block
   (see the arcade owner[the owner deploy step](./the owner deploy step)apos;s deploy step for deploy steps).
6. Client: spectator banner + jump-in, ready panel with roster, countdown
   overlay. Keep your offline single-player path working when the socket
   isn't connected.
7. Verify like four-ponq was verified: a scripted multi-client test that
   walks hello→ready→countdown→playing→spectate→join-at-boundary→
   countdown-cancel, plus `/presence` values at each phase.

## 6. What four-ponq proved (so you don't re-litigate it)

All of this is live and was verified end-to-end on 2026-06-11 — 29/29
scripted session checks, 8/8 browser UI checks, 4/4 hub badge checks:
distinct seats, shared authoritative state, spectator snapshots, deferred
seating at the next serve, input ownership after seating, countdown cancel
semantics, bot takeover on disconnect, room reset when the last person
leaves, and presence correctness at every stage. The reference
implementation lives in the worked-examples repo — see `terrabyte-sports/`
(its `server/` Room + `src/net/` client), which forks this exact session layer.
