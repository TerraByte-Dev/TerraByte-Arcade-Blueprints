# 04 — Real-Time Multiplayer Blueprint

> **What this doc is.** A reusable recipe for turning *any* arcade game into a
> real-time, networked multiplayer game — friends on different laptops sharing
> one live game state. It generalizes the pattern that is **live in production
> today** in `four-ponq` (the worked example throughout). Read the
> [game contract](./01-the-game-contract.md) and the static single-player deploy
> path in the arcade owner[03 — Deploy a Game](./the owner deploy step)apos;s deploy step first if you haven't; this
> doc adds the network layer on top of them.

This is the hardest of the blueprints, so it is also the most worth doing once,
carefully, and then copying. Every section explains the *why* before the *how*,
defines each term the first time, and gives copy-pasteable TypeScript skeletons
so you don't have to reverse-engineer `four-ponq` to start a new game.

**Cross-links in this set:**
[00 — Start Here](./00-START-HERE.md) ·
[01 — The Game Contract](./01-the-game-contract.md) ·
[02 — The Wii HOME Menu](./02-wii-home-menu.md) ·
the arcade owner[03 — Deploy a Game](./the owner deploy step)apos;s deploy step ·
[05 — Troubleshooting & Gotchas](./05-troubleshooting-and-gotchas.md)

When this doc references real source, see the public **worked-examples repo**
[`TerraByte-Dev/terrabyte-arcade-games`](https://github.com/TerraByte-Dev/terrabyte-arcade-games) —
e.g. the `necrobyte-rivals/` folder (the richest multiplayer example). Paths below are
labeled, not linked, so this folder stays self-contained.

---

## Table of contents

- [(a) The mental model](#a-the-mental-model)
- [(b) Pure simulation modules — the keystone](#b-pure-simulation-modules--the-keystone)
- [(c) The wire protocol](#c-the-wire-protocol)
- [(d) The server](#d-the-server)
- [(e) The client netcode](#e-the-client-netcode)
- [(f) The coordinate contract](#f-the-coordinate-contract)
- [(g) Build & packaging](#g-build--packaging)
- [(h) Infrastructure — Caddy, Cloudflare, the Access wall](#h-infrastructure--caddy-cloudflare-and-the-access-wall)
- [(i) Resource budget on the 2-core host](#i-resource-budget-on-the-2-core-host)
- [(j) What's next beyond v1](#j-whats-next-beyond-v1)

---

## (a) The mental model

A **networked multiplayer game** means there is one shared copy of the game
state that nobody's browser owns. Friends each open the same URL; what they see
is a *picture* of that shared state, not their own private simulation.

The model we use is **server-authoritative**. "Authoritative" just means: the
server holds the one true game state, and everyone else trusts it. Concretely:

```
Friend A's browser ─┐
Friend B's browser ─┤  inputs (key down/up)  ─►  ┌────────────────────────┐
Friend C's browser ─┤ ─────────────────────────► │  ONE Node process       │
Friend D's browser ─┘                            │  (the game container)   │
                                                 │                         │
        ◄── snapshots (state pictures) ──────────│  • serves the static     │
        ◄── events (sound/fx cues) ──────────────│    client at  /          │
                                                 │  • WebSocket at  /ws     │
                                                 │  • runs the simulation   │
                                                 │  • fills empty slots      │
                                                 │    with bots             │
                                                 └────────────────────────┘
```

The five load-bearing ideas:

1. **One process serves both halves.** A single Node container serves the static
   client bundle (the HTML/JS/CSS the browser downloads) for normal HTTP
   requests, *and* handles the WebSocket upgrade at `/ws`. There is no separate
   "backend" container. This matches the arcade's one-container-per-game rule —
   see the arcade owner[03 — Deploy a Game](./the owner deploy step)apos;s deploy step.

   > **WebSocket / "WS"**: a persistent two-way connection a browser opens to a
   > server, so messages can flow both directions continuously without re-asking
   > (unlike a normal HTTP request, which is one question → one answer → done).
   > The browser "upgrades" an HTTP connection to a WebSocket; `/ws` is just the
   > URL path where the server agrees to that upgrade.

2. **The server runs the simulation; clients render it.** The server steps the
   game forward (moves the ball, runs collisions) on a fixed clock. Clients do
   *not* simulate the ball or the other players — they draw whatever the server
   last told them.

3. **Clients render from snapshots.** A **snapshot** is a compact message: "here
   is the whole game state right now." The server broadcasts snapshots many
   times a second; the client smooths between them so motion looks fluid even
   though snapshots arrive in discrete steps.

4. **Bots fill empty slots.** Every empty player slot can be driven by a bot
   *on the server* using the same AI code. A game with one human and three bots
   is identical, code-wise, to four humans — the server doesn't care whether a
   slot's inputs come from a socket or from the bot brain.

5. **Each client predicts its own input.** Waiting for the server to confirm
   your own paddle moved would feel laggy. So the client moves your *own* paddle
   immediately (locally), then quietly corrects toward the server's truth as
   snapshots arrive. This is **client-side prediction**.

`four-ponq` is the proof: its simulation runs **identically** in the browser
(offline single-player) and headless on the server (networked). That's only
possible because of the next section.

---

## (b) Pure simulation modules — the keystone

This is the single most important architectural decision, and the thing to get
right *first*. Everything else depends on it.

### The rule

> **All game logic lives in "pure" modules with zero engine and zero DOM
> imports.** No Phaser, no `window`, no `document`, no `canvas`, no `Image`, no
> Web Audio. Just functions that take state in and give new state out.

"Pure" here means a module that touches nothing but plain data. A pure step
function looks like `step(state, input, dt) → events` — it reads and mutates a
state object and returns a list of things that happened, and that's it.

### Why this matters so much

The same compiled simulation has to run in **two completely different
environments**:

| Environment | Runs in | Has a DOM? | Has Phaser? |
|---|---|---|---|
| Offline single-player (browser) | the player's tab | yes | yes |
| Headless server (Node) | the container | **no** | **no** |

If your physics function reaches for `this.scene.add.sprite(...)` or
`window.innerWidth`, it **cannot run on the server** — Node has no such globals.
By keeping the simulation pure, the *exact same source files* compile for both
the browser bundle and the Node server. There is one definition of "how the ball
bounces," and both sides obey it. No drift, no "the server thinks the ball is
here but the client thinks it's there because two people implemented the physics
twice."

A second payoff: the **offline single-player game keeps working**. Because the
pure sim doesn't need a server, a disconnected client can still run the whole
game locally as a fallback (see [(e)](#e-the-client-netcode)).

### How four-ponq did it

The pure modules live in the **worked-examples repo** under
`necrobyte-rivals/src/sim/`:

```
src/sim/
├── types.ts       — SimState, SimPlayer, ArenaGeometry, PlayerInput, SimEvent…
├── math.ts        — Vec2, clamp, lerp, angle helpers (no engine math)
├── constants.ts   — tunables (paddle speed, max ball speed, shields…)
├── geometry.ts    — arena layout, paddle arcs, paddle clamping
├── physics.ts     — the step functions: advanceBall, stepTriangleMotion,
│                    resetRound, stepCaughtBall, applyTriangleGravity…
└── bot.ts         — stepBotPaddle(): pure "state in → new angle out" AI
```

Each file's header literally says *"Zero Phaser imports — everything here can run
headless on a Node server."* The bot is the cleanest illustration — its whole
contract is state in, angle out:

```ts
// src/sim/bot.ts (abbreviated from the real file)
export function stepBotPaddle(
  player: SimPlayer,
  ball: Vec2,
  arena: ArenaGeometry,
  botSpeed: number,
  dt: number
): number {
  // Aim at the ball's angle from the arena center, clamp into the paddle's
  // arc, then move toward it at the difficulty-scaled speed. No DOM, no engine.
  const targetAngle = normalizeAngle(Math.atan2(ball.y - arena.center.y, ball.x - arena.center.x));
  const target = clampAngleToArc(targetAngle, player.arcStart, player.arcEnd, /*margin*/ …);
  const delta = shortestAngleDelta(player.paddleAngle, target);
  return normalizeAngle(player.paddleAngle + clamp(delta, -botSpeed * dt, botSpeed * dt));
}
```

The state container is a single plain object the step functions mutate in place:

```ts
// src/sim/types.ts (abbreviated)
export interface SimState {
  players: SimPlayer[];
  ball: Vec2;
  velocity: Vec2;
  mode: "menu" | "playing" | "paused" | "matchOver";
  // …round counters, timers, last-touch bookkeeping, botFill, difficulty…
}
```

> **`rng` injection (determinism, optional).** `four-ponq` passes a random
> function `rng: () => number` into the step functions rather than calling
> `Math.random()` inside them. v1 just hands them `Math.random`, but because the
> randomness is *injected*, you could later feed a seeded RNG to both sides and
> get identical results — the door to replays and rollback is left open without
> any rework.

### The litmus test for your new game

Before you write a single line of server or netcode, restructure your game so
this is true: **you can `import` every gameplay function into a Node script that
has no DOM, call them in a loop, and the game advances.** If you can't, you have
engine code tangled into your logic — untangle it first. In `four-ponq` this
"refactor the sim out of the engine, no behavior change" was milestone 1 and it
paid for itself many times over.

---

## (c) The wire protocol

The **wire protocol** is the exact set of messages the client and server send
each other, and what each field means. Get this written down and *shared* before
you write either side.

### One shared file, imported by both ends

There is **exactly one** protocol definition, and **both** the client and the
server import it. In the worked examples it's `necrobyte-rivals/shared/protocol.ts`
(in the `terrabyte-arcade-games` repo). Its header says it best: *"SINGLE SOURCE OF TRUTH.
Imported by BOTH the server and the client. Do not fork or redefine these types
anywhere else."*

This matters because the protocol is a *contract*: if the two sides disagree on
even one field name, messages silently break. By importing the same TypeScript
types, the compiler refuses to build if the sides drift apart. The file has
**zero runtime dependencies** (just `type`s and plain `const`s) so it compiles
cleanly under both the DOM-free server config and the browser config.

### The message set (generalized)

Messages use a single discriminator field `t` (for "type"). Here is the
generalized protocol, annotated — adapt the payloads to your game, keep the
shape:

```ts
// shared/protocol.ts — the SINGLE source of truth, imported by client + server.

/** Server simulation steps per second (how often physics advances). */
export const SIM_HZ = 60;
/** Snapshots broadcast to clients per second (how often state is sent). */
export const SNAP_HZ = 30;
/** Max human players (slots) per room. */
export const MAX_PLAYERS = 4;

// ── Client → Server ────────────────────────────────────────────────────────
export type ClientMsg =
  /** Join the room. Sent once, right after the socket opens. */
  | { t: "hello"; name: string }
  /** CHANGE-ONLY input. Each field is "sticky": it stays in effect on the
   *  server until the next input message overrides it. Sent on key down/up,
   *  NOT every frame. (Replace these booleans with YOUR game's controls.) */
  | { t: "input"; ccw: boolean; cw: boolean; charge: boolean }
  /** Start / restart a match from the lobby or after game-over. */
  | { t: "start" }
  /** A room toggle (here: bot-fill on/off). Add your own as needed. */
  | { t: "setBots"; on: boolean };

// ── Shared view types ──────────────────────────────────────────────────────
export interface PlayerView {
  slot: number;        // 0..MAX_PLAYERS-1
  name: string;
  isBot: boolean;      // empty slot currently driven by a bot
  connected: boolean;  // a human is in this slot
}

// ── Server → Client ────────────────────────────────────────────────────────
export type ServerMsg =
  /** Sent ONCE on connect. slot is 0..3, or -1 = spectator (room full). */
  | { t: "welcome"; clientId: string; slot: number; snapHz: number }
  /** Lobby/roster + match mode. Sent on ANY room change (join/leave/start). */
  | { t: "room"; players: PlayerView[]; mode: "lobby" | "playing" | "matchOver"; botFill: boolean }
  /** Per-tick game-state snapshot. Arrays are indexed by slot 0..3.
   *  This is the high-frequency message; keep it COMPACT. */
  | {
      t: "snap";
      tick: number;                 // monotonic sim tick number
      ball: { x: number; y: number };
      paddles: number[];            // per-slot angle (your game: positions/etc.)
      charges: number[];
      shields: number[];
      eliminated: boolean[];
    }
  /** Fire-and-forget cue for client sound/fx. NOT state — just "this happened". */
  | { t: "event"; kind: string; data?: unknown }   // e.g. ballHit | goal | matchOver
  /** Recoverable protocol/room error (bad message, room full, etc.). */
  | { t: "error"; code: string; message: string };
```

### The three rate dials and why they're different

| Dial | `four-ponq` value | What it controls |
|---|---|---|
| **Sim rate** (`SIM_HZ`) | 60 Hz | How often the server steps physics. High = smooth, accurate simulation. |
| **Snapshot rate** (`SNAP_HZ`) | 30 Hz | How often the server *sends* state. Lower than sim rate to save bandwidth — the client interpolates the gaps. |
| **Input rate** | change-only (~handful/sec) | The client sends input only when a key's state actually changes, not every frame. |

The server broadcasts a snapshot every `SIM_HZ / SNAP_HZ` ticks (here every 2nd
tick). Why send less often than you simulate? Because the client *smooths*
between snapshots (see [(e)](#e-the-client-netcode)), so 30 Hz looks just as good
as 60 Hz on screen while halving the data sent. `four-ponq`'s estimate: a
snapshot is ~80 bytes of JSON; 30 Hz × 4 players ≈ 6 KB/s out per room — trivial.

### Change-only sticky inputs (the key bandwidth trick)

> **Sticky input**: the server remembers your last input and keeps applying it
> every tick until you send a new one. So "hold the left key" is *one* message
> (`ccw: true`), not 60 messages a second. When you release, you send *one* more
> (`ccw: false`).

The client enforces this: it only sends an `input` message when a field actually
changed from what it last sent. The server stores each slot's input and re-reads
it every tick. This is why a fast-twitch game still produces only a few messages
per second per player.

### Two flavors of server→client data

Keep these mentally separate:

- **`snap`** = *continuous state* (positions, angles). Sent every snapshot tick.
  Lossy by nature — if one is dropped, the next one fully replaces it, so a lost
  snapshot self-heals.
- **`event`** = *discrete moments* ("ball was hit", "goal scored", "match
  over"). Fire-and-forget cues the client uses to play a sound or particle
  effect. They carry no state you can't already see in `snap`; they just time a
  sound to the moment it happened, so all clients hear the hit together.

---

## (d) The server

The server is one Node process doing two jobs: **serve the static client**, and
**run the authoritative game** behind a WebSocket. In the worked examples these are
`necrobyte-rivals/server/index.ts` (the HTTP+WS wiring) and
`necrobyte-rivals/server/room.ts` (the game logic), both in the `terrabyte-arcade-games` repo.

### The HTTP + WebSocket entry point

Use bare `node:http` plus the tiny [`ws`](https://www.npmjs.com/package/ws)
library — no Express needed for "serve a folder + one socket path." The entry
point:

1. Serves the built client from `./dist` for every route **except** `/ws`.
2. Accepts the WebSocket upgrade **only** at `/ws`; rejects any other upgrade.
3. Hands each socket to the `Room`.

```ts
// server/index.ts — skeleton (real file is in the home-arcade repo)
import http from "node:http";
import { WebSocketServer, type WebSocket } from "ws";
import type { ClientMsg } from "../shared/protocol";
import { Room, type Connection } from "./room";

const PORT = Number(process.env.PORT) || 3000;  // arcade contract: 3000
const HOST = "0.0.0.0";                          // bind ALL interfaces, never localhost
const WS_PATH = "/ws";

// 1) Static file server for the built client (dist/). index.html → "no-cache";
//    hashed /assets/* → "public, max-age=31536000, immutable" (see (g)).
const server = http.createServer((req, res) => {
  handleStatic(req, res).catch(() => res.writeHead(500).end("error"));
});

// 2) One shared room for v1. (Room codes → many rooms is a v2 step; see (j).)
const room = new Room();

// 3) Authorize the upgrade path ourselves: only /ws becomes a WebSocket.
const wss = new WebSocketServer({ noServer: true });
server.on("upgrade", (req, socket, head) => {
  const { pathname } = new URL(req.url ?? "/", `http://${req.headers.host}`);
  if (pathname !== WS_PATH) {                    // anything but /ws is rejected
    socket.write("HTTP/1.1 404 Not Found\r\n\r\n");
    socket.destroy();
    return;
  }
  wss.handleUpgrade(req, socket, head, (ws) => wss.emit("connection", ws, req));
});

// 4) Per-connection lifecycle: parse messages, route to the Room, clean up.
wss.on("connection", (ws: WebSocket) => {
  const clientId = crypto.randomUUID();
  let joined = false;
  const conn: Connection = {
    clientId,
    send(msg) { if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg)); },
  };

  ws.on("message", (raw) => {
    let msg: ClientMsg;
    try { msg = JSON.parse(raw.toString()); }
    catch { return conn.send({ t: "error", code: "bad_json", message: "malformed" }); }

    switch (msg.t) {
      case "hello":   if (!joined) { joined = true; room.join(conn, msg.name); } break;
      case "input":   if (joined) room.setInput(clientId, !!msg.ccw, !!msg.cw, !!msg.charge); break;
      case "start":   if (joined) room.start(); break;
      case "setBots": if (joined) room.setBots(!!msg.on); break;
      default:        conn.send({ t: "error", code: "unknown_type", message: "?" });
    }
  });

  const cleanup = () => { if (joined) room.leave(clientId); };  // free slot on drop
  ws.on("close", cleanup);
  ws.on("error", cleanup);
});

server.listen(PORT, HOST);
```

Two details worth copying exactly:

- **`noServer: true` + manual `upgrade` handling.** This lets you reject every
  upgrade that isn't exactly `/ws`. Without it, the WS library would happily
  upgrade *any* path.
- **`0.0.0.0`, not `localhost`.** Inside a container, binding `localhost`/
  `127.0.0.1` makes the server unreachable from Caddy (which is a *different*
  container on the Docker network). Bind `0.0.0.0` so it accepts connections on
  all interfaces. This is the single most common "Caddy returns 502" mistake.

### The Room: slots, the fixed-step tick, bots, snapshots

The `Room` owns **all** game state and the tick loop. The WS layer just forwards
lifecycle calls (`join` / `setInput` / `start` / `leave`) into it.

**Slots.** A room has `MAX_PLAYERS` paddle slots (0..3). Each slot holds either a
connected human's `clientId` (and their latest sticky input) or is empty. On
`hello`, the room assigns the **lowest free slot**; if all are taken, the joiner
becomes a spectator (`slot = -1`).

**The fixed-step tick.** A `setInterval` runs at `SIM_HZ` (60×/sec). Each tick:
advance the simulation by a *fixed* `dt = 1/SIM_HZ` using the **pure modules from
[(b)](#b-pure-simulation-modules--the-keystone)**, then every `SNAP_EVERY` ticks,
broadcast a snapshot. Fixed timestep (not "time since last frame") keeps physics
identical to the offline game and deterministic.

```ts
// server/room.ts — the heart of the tick loop (skeleton)
import { SIM_HZ, SNAP_HZ, MAX_PLAYERS, type ServerMsg } from "../shared/protocol";
import { advanceBall, stepBotPaddle /* …pure sim imports… */ } from "../src/sim/…";

const TICK_DT = 1 / SIM_HZ;                            // fixed timestep, seconds
const SNAP_EVERY = Math.max(1, Math.round(SIM_HZ / SNAP_HZ));  // 60/30 = 2

export class Room {
  private slots = /* MAX_PLAYERS empty slots, each: {clientId, input, name} */;
  private sim   = /* one SimState built in the CANONICAL arena — see (f) */;
  private conns = new Map<string, Connection>();
  private tick = 0;
  private timer: ReturnType<typeof setInterval> | null = null;

  // Start the loop only when a human is present AND a match is playing.
  private ensureLoop() {
    if (this.timer || !this.hasHuman() || this.sim.mode !== "playing") return;
    this.timer = setInterval(() => this.step(), Math.round(1000 / SIM_HZ));
  }
  // Stop ticking when nobody's connected — saves CPU on the 2-core host.
  private maybeIdle() {
    if (!this.hasHuman() && this.timer) { clearInterval(this.timer); this.timer = null; }
  }

  private step() {
    const dt = TICK_DT;
    // 1) Move every paddle. Humans use their sticky input; empty slots use the
    //    PURE bot brain when bot-fill is on; otherwise hold still.
    for (let i = 0; i < MAX_PLAYERS; i++) {
      const slot = this.slots[i];
      if (slot.clientId !== null) applyHumanInput(this.sim.players[i], slot.input, dt);
      else if (this.sim.botFill)  this.sim.players[i].paddleAngle =
        stepBotPaddle(this.sim.players[i], this.sim.ball, this.arena, botSpeed, dt);
    }
    // 2) Advance the simulation using the SAME pure functions the browser uses.
    const events = advanceBall(this.sim, this.arena, dt, /*…*/ this.rng);
    // 3) Turn sim events into client cues (sound/fx). Fire-and-forget.
    for (const e of events) this.broadcastEvent(mapKind(e));   // ballHit/goal/…
    // 4) Every SNAP_EVERY ticks, send a snapshot of the whole state.
    if (++this.tick % SNAP_EVERY === 0) this.broadcastSnap();
  }

  private broadcastSnap() {
    const msg: ServerMsg = {
      t: "snap", tick: this.tick,
      ball: { x: this.sim.ball.x, y: this.sim.ball.y },
      paddles:    this.sim.players.map((p) => p.paddleAngle),
      charges:    this.sim.players.map((p) => p.charge),
      shields:    this.sim.players.map((p) => p.shields),
      eliminated: this.sim.players.map((p) => p.eliminated),
    };
    for (const c of this.conns.values()) c.send(msg);          // broadcast to all
  }
}
```

**Bot fill via the pure bot.** Notice the bot path in `step()` calls the very
same `stepBotPaddle` the offline game uses. A bot is not a special networked
entity — it's just "the slot has no human, so ask the pure AI what angle it
wants this tick." This is why one-human-three-bots and four-humans are the same
code.

**Connection lifecycle.**

- **`join`** (on `hello`): register the connection, assign the lowest free slot,
  mark that sim player `humanControlled = true`, send the joiner `welcome` +
  `room`, broadcast `room` to everyone, and `ensureLoop()`.
- **`setInput`** (on `input`): overwrite that slot's sticky input.
- **`leave`** (on socket close/error): **free the slot** — set `clientId = null`,
  `humanControlled = false`. If bot-fill is on, a bot seamlessly takes the slot
  next tick (no special handoff needed — the empty slot just starts asking the
  bot brain). Broadcast `room`; `maybeIdle()` to stop the loop if the room
  emptied. This is the "disconnect frees a slot and a bot takes over" behavior.

**Static handler caching (do not skip).** The same process serves the built
client. Set cache headers carefully (this is the server's job, replacing what
nginx does for a static game — see the `vite-static`/`plain-html` templates):

- `index.html` → `Cache-Control: no-cache` — always revalidate, so a redeploy's
  new menu / overlay shows up immediately.
- hashed `/assets/*` → `Cache-Control: public, max-age=31536000, immutable` —
  these filenames change when content changes, so they're safe to cache forever.
- Unknown non-asset route → fall back to `index.html` (SPA routing). But a
  **missing hashed asset is a hard 404**, never an HTML fallback — returning HTML
  for a `.js` URL would break with a wrong content-type error.

---

## (e) The client netcode

The client's job is the inverse of the server's: take the incoming `snap` stream
and turn it into smooth on-screen motion, while making *your own* input feel
instant. In the worked examples this is `necrobyte-rivals/src/net/client.ts` (a single
`NetClient` class) in the `terrabyte-arcade-games` repo. Crucially, the client **does not
simulate** the ball or other players — it only reads, interpolates, and predicts.

### Connect to `wss` derived from the page location

The single most important client rule, and a CLAUDE.md hard requirement:

> **Never hardcode `ws://localhost` or an IP.** Derive the WebSocket URL from
> `location`. The arcade edge is HTTPS-only, so the connection must be `wss://`
> (the secure form), and it must go to the *same host the page was served from*.

```ts
connect(): void {
  // https page → wss; http (local dev) → ws. Same host, same /ws path.
  const proto = location.protocol === "https:" ? "wss" : "ws";
  const url = `${proto}://${location.host}/ws`;
  this.ws = new WebSocket(url);

  this.ws.addEventListener("open",    () => this.send({ t: "hello", name: this.name }));
  this.ws.addEventListener("message", (ev) => this.onMessage(ev));
  this.ws.addEventListener("close",   () => this.setState("closed"));
  this.ws.addEventListener("error",   () => this.setState("error"));
}
```

Deriving from `location` means the same code works on `localhost` during dev
(`ws://`) and on `https://yourgame.terrabyte.vip` in production (`wss://`) with
zero changes. Why `wss` specifically: Cloudflare terminates HTTPS at the edge, so
the browser is always on a secure page; a plain `ws://` from an `https://` page
is blocked by the browser as mixed content.

### Buffer + interpolate everyone else ~100 ms behind

Snapshots arrive 30×/sec in discrete steps. If you drew each one the instant it
arrived, motion would stutter on any network jitter. Instead:

> **Interpolation**: keep the last few snapshots in a buffer, and render the
> world as it was a fixed *delay* ago (`four-ponq` uses **100 ms**), smoothly
> blending between the two snapshots that bracket that past moment.

You're deliberately rendering slightly in the past so you always have a "next"
snapshot to blend toward. The trade is 100 ms of visual latency for completely
jitter-free motion — a great deal for this kind of game.

```ts
// Keep arriving snapshots, timestamped on receipt (client clock).
private ingestSnap(msg: SnapMsg): void {
  this.snaps.push({ clientTime: performance.now(), ...msg });
  // Trim old snaps; keep at least 2 so we always have interpolation endpoints.
  const cutoff = performance.now() - SNAP_BUFFER_MS;
  while (this.snaps.length > 2 && this.snaps[0].clientTime < cutoff) this.snaps.shift();
  // …then reconcile our own paddle toward the server (see prediction below).
}

// Each render frame, read the world as it was INTERP_DELAY_MS ago.
read(mapBall: (x: number, y: number) => { x: number; y: number }) {
  const renderTime = performance.now() - INTERP_DELAY_MS;       // 100 ms behind
  const { a, b, t } = this.bracket(renderTime);                 // two snaps + blend 0..1
  const ballSim = lerpBall(a.ball, b.ball, t);
  const ball = mapBall(ballSim.x, ballSim.y);                   // sim → render space, see (f)
  const paddles = a.paddles.map((pa, i) =>
    i === this.slot && this.hasPrediction
      ? this.predictedAngle                                     // OWN paddle: predicted
      : lerpAngle(pa, b.paddles[i] ?? pa, t));                  // others: interpolated
  return { ball, paddles, /* charges, shields, eliminated… */ };
}
```

Angles interpolate "the short way around the circle" (a tiny helper that wraps at
2π); positions interpolate linearly. Discrete values (shields, eliminated) just
take the newer snapshot — no blending.

### Predict + reconcile your own input

Your own paddle is special: it must feel instant, so you can't wait 100 ms for
the server. So the client runs a **tiny local prediction** of just *your* paddle:

1. **Predict.** Every frame, move your predicted angle by your local input × a
   paddle speed (roughly matching the server's). On screen, your paddle responds
   the instant you press a key.
2. **Reconcile.** When each `snap` arrives, the server tells you where your
   paddle *actually* is. Gently ease your prediction toward that authoritative
   value (`four-ponq` eases 25% of the error per snapshot; if the error is tiny,
   just snap to exact). The correction is invisible because it's small and
   continuous.

```ts
// 1) Predict every frame from sticky local input.
predict(dt: number): void {
  if (this.slot < 0 || !this.hasPrediction) return;            // spectator / no baseline
  const dir = (this.localInput.cw ? 1 : 0) - (this.localInput.ccw ? 1 : 0);
  if (dir) this.predictedAngle = normalize(this.predictedAngle + dir * PREDICT_SPEED * dt);
}

// 2) Reconcile toward the server on each snapshot.
private reconcile(serverAngle: number): void {
  if (!this.hasPrediction) { this.predictedAngle = serverAngle; this.hasPrediction = true; return; }
  const err = shortestAngle(this.predictedAngle, serverAngle);
  this.predictedAngle = Math.abs(err) < SNAP_EPSILON
    ? serverAngle                                              // close enough → snap
    : normalize(this.predictedAngle + err * RECONCILE_RATE);  // else ease 25% of the way
}
```

The predicted speed doesn't have to match the server exactly — the per-snapshot
reconcile mops up any drift, so it's fine (even desirable) to predict a touch
conservatively so you never badly overshoot.

### Keep the offline sim as a fallback

Because the simulation is pure ([(b)](#b-pure-simulation-modules--the-keystone)),
the client can still run the *whole game locally* when it isn't connected — the
exact offline single-player path. So the structure is:

- **Connected** → render from `NetClient.read()`; send input changes; don't run
  local physics.
- **Not connected** (or connection failed) → fall back to the local pure sim and
  play single-player against bots, identical to the offline build.

This is why a network hiccup degrades to "playing solo" instead of a black
screen, and why the same game ships as both the static build (02) and the
networked build (this doc).

### Sound/fx from events

Wire `event` messages to your audio/particles via a callback (`onEvent(kind,
data)`). Because the server emits these at the authoritative moment, every
client plays the hit sound at the same time — consistent with the shared state,
rather than each browser guessing when a collision happened.

---

## (f) The coordinate contract

This is a small idea that causes large bugs if you skip it.

> **The coordinate contract**: the server simulates in a single, *fixed*
> "canonical" arena size. The client maps that fixed space into whatever its own
> browser window happens to be. **Both ends must hard-agree on the canonical
> number.**

### Why it's needed

Friend A's window might be 1440×900; friend B's might be 1024×768. If the server
simulated in "whoever's window" units, there would be no single truth for where
the ball is. So the server picks one fixed arena — `four-ponq` uses **960 × 640**
— and *always* simulates there. Snapshot ball coordinates (`snap.ball.x/y`) are
in that fixed sim space. Each client then **remaps** those coordinates to fit its
own canvas when drawing.

```ts
// shared/agreed constant, present on BOTH sides (server room.ts AND client net.ts)
export const NET_ARENA_WIDTH  = 960;
export const NET_ARENA_HEIGHT = 640;

// Server: build the sim in the canonical arena, ALWAYS.
this.arena = computeArena(NET_ARENA_WIDTH, NET_ARENA_HEIGHT);

// Client: remap a sim-space ball point into THIS browser's render arena.
function mapBall(simX: number, simY: number) {
  return {
    x: (simX / NET_ARENA_WIDTH)  * myCanvasWidth,
    y: (simY / NET_ARENA_HEIGHT) * myCanvasHeight,
  };
}
```

### What does and doesn't need remapping

- **Positions** (ball x/y) → **must** be remapped (sim space → render space).
- **Angles** (paddle angles) → **frame-independent**, stream straight through. An
  angle is the same whether the arena is 960 px or 1440 px wide, so no remap.

`four-ponq` defines `NET_ARENA_WIDTH/HEIGHT = 960/640` in **both**
`server/room.ts` and `src/net/client.ts`, each with a comment that the *other*
file must match. If you ever change the number, change it in both places — they
are a matched pair. Pick your game's canonical size once, write it down in both
files, and never let them diverge.

---

## (g) Build & packaging

A networked game's container is shaped differently from a static one. The static
path (the arcade owner[03 — Deploy a Game](./the owner deploy step)apos;s deploy step, `vite-static`/`plain-html`
templates) builds the client and serves it with nginx. A networked game builds
the client **and** compiles the server, and the runtime is **Node, not nginx** —
because Node is what runs your `/ws` server.

### The node-ws Dockerfile shape

Three stages, all on `node:20-alpine` (Alpine keeps the image small — important
on the slow HDD; see [(i)](#i-resource-budget-on-the-2-core-host)):

```dockerfile
# ---------- Stage 1: build (client bundle + compiled server) ----------
FROM node:20-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci                       # ALL deps (vite, typescript, ws…)
COPY . .
RUN npm run build                # build:client (→ dist/) THEN build:server (→ dist-server/)

# ---------- Stage 2: production deps only ----------
FROM node:20-alpine AS deps
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev            # runtime carries `ws`, NOT vite/typescript

# ---------- Stage 3: runtime (node, NOT nginx) ----------
FROM node:20-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production
COPY --from=deps  /app/node_modules ./node_modules   # prod deps only
COPY --from=build /app/dist-server  ./dist-server     # compiled server
COPY --from=build /app/dist         ./dist            # static client bundle
COPY package.json ./
EXPOSE 3000                       # arcade contract: HTTP+WS on 3000
CMD ["node", "dist-server/server/index.js"]
```

The multi-stage split keeps the runtime image lean: the build toolchain
(vite/typescript) never ships. The runtime only carries `ws` and your compiled
output.

### The ESM-package / CommonJS-server gotcha

This one will bite you if you don't know it. Most modern web games set
`"type": "module"` in `package.json` (so Vite/the browser bundle use ES Modules,
"ESM" — the modern `import`/`export` system). But the **server** is compiled by
TypeScript to **CommonJS** (the older `require()` module system Node runs most
reliably). If you do nothing, Node sees `"type": "module"` at the package root,
assumes the compiled `.js` files are also ESM, and crashes on the `require()`
calls the compiler emitted.

`four-ponq`'s fix: the `build:server` script writes a *tiny marker file* next to
the compiled server that says "this folder is CommonJS," which overrides the
package-level setting for that folder only:

```jsonc
// package.json scripts (abbreviated)
{
  "type": "module",                              // client/browser side is ESM
  "scripts": {
    "build:client": "tsc && vite build",         // → dist/
    "build:server": "tsc -p tsconfig.server.json && node -e \"require('fs').writeFileSync('dist-server/package.json', JSON.stringify({type:'commonjs'}))\"",
    "build":  "npm run build:client && npm run build:server",
    "start":  "node dist-server/server/index.js"
  }
}
```

That `node -e "…writeFileSync('dist-server/package.json', {type:'commonjs'})"`
drops a `dist-server/package.json` containing `{"type":"commonjs"}`. Node reads
the *nearest* `package.json` walking up from a file, finds that one first, and
runs the compiled output as CommonJS — even though the project root is ESM.

The server's TypeScript config compiles the server **and** the shared protocol
**and** the pure sim, with a **DOM-free** lib set — which doubles as proof the sim
is truly pure (if a DOM reference snuck in, this build fails):

```jsonc
// tsconfig.server.json (abbreviated)
{
  "compilerOptions": {
    "module": "commonjs",
    "lib": ["ES2020"],          // NO "DOM" — headless. A DOM import here = build error.
    "outDir": "dist-server",
    "rootDir": ".",
    "strict": true,
    "noEmitOnError": true
  },
  "include": ["server/**/*.ts", "shared/**/*.ts", "src/sim/**/*.ts"]
}
```

### Bump the mem_limit

A node-ws game holds a live process + sockets + sim, so it needs more headroom
than a static nginx game. In `config/docker-compose.yml` (in the home-arcade
repo) a static game sets something like `mem_limit: 64m`; give a networked game
more (`four-ponq` runs at `128m`). Watch real usage with `docker stats` and tune
— see [(i)](#i-resource-budget-on-the-2-core-host). Also keep the standard arcade
rules from [01 — The Game Contract](./01-the-game-contract.md) and
the arcade owner[03 — Deploy a Game](./the owner deploy step)apos;s deploy step: **no published
host ports** (no `ports:` — Caddy reaches the game over the Docker network), and
in-memory state only (no DB, no volumes).

---

## (h) Infrastructure — Caddy, Cloudflare, and the Access wall

The good news: **WebSockets need no special infrastructure.** A networked game
deploys exactly like a static one (see
the arcade owner[03 — Deploy a Game](./the owner deploy step)apos;s deploy step) — the same `reverse_proxy`
block, the same Cloudflare ingress entry, the same proxied DNS record.

### Caddy and Cloudflare pass WS through transparently

A WebSocket starts life as an ordinary HTTP request that asks to "upgrade." Both
Caddy and Cloudflare understand and forward that upgrade automatically. So the
Caddyfile block for a networked game is **identical** to a static one:

```caddyfile
# config/Caddyfile (in the home-arcade repo)
yourgame.terrabyte.vip:80 {
    import arcade_home            # wires the Wii HOME overlay (/__arcade/*) — see doc 02
    reverse_proxy yourgame:3000   # same block handles HTTP *and* the /ws upgrade
}
```

No `@websocket` matcher, no special header config — `reverse_proxy` carries the
upgrade through to your Node process on its own. Likewise, the Cloudflare Tunnel
ingress entry and the proxied DNS CNAME are the same per-game steps as any other
game. The only meaningful difference from a static game is the Dockerfile shape
in [(g)](#g-build--packaging) and the bumped `mem_limit`.

### The one real gotcha: the Cloudflare Access wall

> **Cloudflare Access**: the Google sign-in wall in front of the whole arcade.
> Every request to `*.terrabyte.vip` must carry a valid Access session cookie or
> it's bounced to the login page. See
> [01 — The Game Contract](./01-the-game-contract.md) for the request-flow
> picture, and [05 — Troubleshooting](./05-troubleshooting-and-gotchas.md) for
> the Access gotchas.

The question multiplayer raises: **does the WebSocket upgrade get through the
login wall?** For a **logged-in, same-origin browser, yes** — and this is proven
live with `four-ponq`. Here's why it just works:

- The player loads `https://yourgame.terrabyte.vip` and signs in with Google.
  Cloudflare sets an Access cookie for the domain.
- The client opens `wss://yourgame.terrabyte.vip/ws` — **same origin** as the
  page. Browsers attach the domain's cookies (including the Access cookie) to the
  WebSocket upgrade request automatically.
- Cloudflare sees a valid Access cookie on the upgrade and lets it through to the
  tunnel. No extra config.

Because we always derive the `wss` URL from `location` ([(e)](#e-the-client-netcode)),
the socket is *always* same-origin, so the cookie *always* rides along. This is
the whole reason the "connect to wss derived from the page location" rule is
non-negotiable.

### The fallback if a future game's upgrade is ever blocked

If you ever build a game where the `wss` upgrade *is* refused at the wall (for
example, a non-browser client, or a service that connects without a logged-in
session), the fix is **not** to drop the login wall for the whole game. Instead,
add a narrowly scoped **Access bypass or service-token policy that covers only
the `/ws` path**, leaving the rest of the game (the page, the assets) fully
login-gated:

- A **bypass** policy on `yourgame.terrabyte.vip/ws` lets the upgrade through
  without a login, while `yourgame.terrabyte.vip/*` stays behind Google sign-in.
- A **service token** is a credential a non-browser client presents on `/ws`
  instead of a Google login.

You almost certainly won't need this for a normal browser game — `four-ponq`
doesn't. It's documented here so a future you knows the *scoped* fix exists and
doesn't reach for the sledgehammer of disabling Access. Keep any such bypass
scoped to `/ws` only.

---

## (i) Resource budget on the 2-core host

The mini PC's binding constraints are its **2 CPU cores** and its **slow 7200 rpm
HDD** — *not* RAM (it has ~12 GB). A networked game adds a live process running a
60 Hz loop, so budget CPU deliberately.

`four-ponq`'s design estimate for one active 4-player room:

| Resource | Per active room (estimate) |
|---|---|
| RAM | ~50 MB |
| CPU | ~10% of one core |
| Bandwidth out | ~6 KB/s (30 Hz × 4 players × ~80 B) |

Practical guidance:

- **The tick loop is the CPU cost.** It runs at `SIM_HZ` only while a match is
  *playing* and a human is present. `four-ponq` deliberately **stops the loop**
  when the room is empty or the match is over (`maybeIdle()` /
  `ensureLoop()` in `room.ts`) so an idle game costs ~0% CPU. Do this in your
  game too — never burn a core on an empty room.
- **One process per game, one room per process (v1).** With a handful of games
  each running at most one active room, you're spending a few tenths of a core
  total — comfortable on 2 cores. The headroom shrinks fast if you let every game
  tick all the time, which is why the idle-stop matters more than the per-room
  cost.
- **Measure, don't guess.** On the mini PC, `docker stats` shows live CPU/MEM per
  container. Bring real friends in, watch the numbers, and tune `mem_limit` and —
  if needed — `SIM_HZ`/`SNAP_HZ` down before adding more concurrent games.
- **Alpine + multi-stage** ([(g)](#g-build--packaging)) keeps the image small so
  the first `docker pull`/build on the slow disk isn't agonizing.

---

## (j) What's next beyond v1

`four-ponq` Stage 1 ships **one shared room, bot-fill, prediction +
interpolation, event-driven sound** — genuinely fun with friends. The roadmap
from here, roughly in value order:

1. **Room codes → concurrent independent games.** Replace the single `Room` with
   a `RoomManager` keyed by a short code (e.g. 4 uppercase letters). `createRoom`
   / `joinRoom` messages (already sketched in the protocol) let separate friend
   groups play at once without colliding. Expire a room after it's had zero
   humans for ~30 s. This is the biggest single upgrade.
2. **A real lobby / ready screen.** A pre-match screen showing the roster, player
   names, a "ready" toggle, and a host "start" button (the `room` message already
   carries the roster and `mode: "lobby"`). Turns "everyone mash start" into a
   proper flow.
3. **Smoother prediction.** Tune the reconcile rate, add input-buffering, or
   move toward server-confirmed input replay for twitchier games. v1's
   ease-25%-per-snap is deliberately simple and good enough for paddle games.
4. **Sound-sync polish.** v1 already emits authoritative `event` cues; refine
   which events fire and add client-side fallback fx for ultra-low-latency feel.
5. **Reconnect.** v1 is best-effort: lose your tab, lose your slot to a bot,
   rejoin into a free slot. A v2 session token on `hello` could restore your exact
   slot mid-match for flaky Wi-Fi. More code; do it only if drops hurt in
   practice.
6. **Variant / mode support.** If your game has variants (four-ponq has a
   `rotating` arena mode), the server simulation must handle each — scope this
   before committing, since it multiplies the sim paths.

Ship each of these as its own deploy. Don't bundle them — the whole point of the
arcade is that one small, verifiable change goes out at a time.

---

## Quick checklist for a new networked game

- [ ] Game logic refactored into **pure modules** (no engine/DOM imports); it
      runs headless in a plain Node loop. — [(b)](#b-pure-simulation-modules--the-keystone)
- [ ] **One shared `protocol.ts`** imported by both client and server; change-only
      sticky inputs; `SIM_HZ`/`SNAP_HZ` chosen. — [(c)](#c-the-wire-protocol)
- [ ] **Server** binds `0.0.0.0:3000`, serves `dist/` for all routes, upgrades
      only `/ws`; `Room` runs a fixed-step tick reusing the pure modules; bot-fill;
      slot freed on disconnect; loop stops when idle. — [(d)](#d-the-server)
- [ ] **Client** connects to `wss` derived from `location`; buffers + interpolates
      others ~100 ms behind; predicts + reconciles its own input; falls back to
      offline sim when disconnected. — [(e)](#e-the-client-netcode)
- [ ] **Coordinate contract**: one canonical arena size written in both server and
      client; positions remapped, angles passed through. — [(f)](#f-the-coordinate-contract)
- [ ] **node-ws Dockerfile** (runtime = node, not nginx); ESM-package /
      CommonJS-server marker; bumped `mem_limit`; no published ports; in-memory
      state. — [(g)](#g-build--packaging)
- [ ] Deploys with the **same Caddy `reverse_proxy` block** + Cloudflare ingress
      as any game; `wss` rides the Access cookie because it's same-origin. — [(h)](#h-infrastructure--caddy-cloudflare-and-the-access-wall)
- [ ] **Idle-stop** the tick loop; watch `docker stats` on the 2-core host. — [(i)](#i-resource-budget-on-the-2-core-host)

> **Worked reference.** Every pattern above is live in the worked-examples repo
> (e.g. `necrobyte-rivals/`): `shared/protocol.ts`, `server/index.ts`, `server/room.ts`,
> `src/net/client.ts`, `src/sim/*`, `Dockerfile`, `tsconfig.server.json`,
> `package.json`. When in doubt, read those files — they are the canonical,
> in-production implementation of this blueprint.
