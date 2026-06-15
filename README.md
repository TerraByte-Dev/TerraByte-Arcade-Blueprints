# TerraByte Arcade — Blueprints

> A starter kit for building a game for the **Terrabyte Arcade** — a friends-only,
> Wii-style web arcade at `https://terrabyte.vip`. Unzip it, open it in your AI coding
> agent (Claude Code or `codex --yolo`), and build a small browser game. When it
> passes `verify`, you send it back and the arcade owner deploys it live at
> `https://<your-game>.terrabyte.vip`.

You don't need any servers, accounts, or infrastructure. **You build the game; the
arcade owner deploys it.** Your job ends at a verified game folder.

## Start here (30 seconds)

1. Open this folder in **Claude Code** or run **`codex --yolo`** in it.
2. Say: *"Let's build a game for the arcade called `<your-idea>`."*
3. The agent reads [`AGENTS.md`](./AGENTS.md) + the contract and builds with you in
   `active-development/<your-game>/`.
4. When it's done: `node terrabyte-arcade/bin/cli.mjs verify active-development/<your-game>`
5. When `verify` exits 0 → [`SUBMIT.md`](./SUBMIT.md).

## What makes a game "arcade-compatible" (the short version)

Full rules: [`blueprints/01-the-game-contract.md`](./blueprints/01-the-game-contract.md) ·
canonical spec: [`terrabyte-arcade/spec/CONTRACT.md`](./terrabyte-arcade/spec/CONTRACT.md).

- Runs as **one Docker container** serving HTTP on **port 3000**, bound to **`0.0.0.0`**.
- Unique **kebab-case id** (`my-game`) — it's your subdomain, container, and folder name.
- WebSockets (if any) use **`wss://${location.host}`** — never a hardcoded host/IP.
- **No published host ports**; **in-memory state only** (no database/disk saves).
- Small **Alpine** image (multi-stage if it builds). Pick a template from
  [`terrabyte-arcade/templates/`](./terrabyte-arcade/templates/).
- Includes the **Wii HOME overlay**: `<script src="/__arcade/home.js" defer></script>`
  in your `index.html`; **pause** on the `arcade:home-open` event, **resume** on
  `arcade:home-close`; **never bind `Esc`** (the arcade owns it) — use **`M`** for your
  own in-game menu. See [`blueprints/02-wii-home-menu.md`](./blueprints/02-wii-home-menu.md).

## What's in here

| Folder | What it's for |
|---|---|
| **`01-brainstorming/`** | Jot your game idea here first (one `.md` per idea). |
| **`active-development/`** | **Build your game here** — one folder per game. |
| **`blueprints/`** | How the arcade works + the contract, overlay, multiplayer, persistence. |
| **`terrabyte-arcade/`** | The toolkit: the canonical contract, the overlay type surface, Dockerfile templates, and the `verify` CLI. |
| **[`SUBMIT.md`](./SUBMIT.md)** | How to send your finished game back. |

## Worked examples

Want to see *finished* arcade games — complete, runnable, contract-compliant? Five are
published as public worked examples (clone them, read them, copy the patterns):

**→ [TerraByte-Dev/terrabyte-arcade-games](https://github.com/TerraByte-Dev/terrabyte-arcade-games)**

| Game | What it shows |
|---|---|
| [`necrobyte-rivals`](https://github.com/TerraByte-Dev/terrabyte-arcade-games/tree/main/necrobyte-rivals) | Authoritative `node-ws` netcode + a pure headless sim — the richest multiplayer example |
| [`terrabyte-sports`](https://github.com/TerraByte-Dev/terrabyte-arcade-games/tree/main/terrabyte-sports) | Phaser 3 client, the session layer (spectate → jump-in → ready), fully synthesized audio |
| [`platform-byte-racing`](https://github.com/TerraByte-Dev/terrabyte-arcade-games/tree/main/platform-byte-racing) | Pure-sim movement + a determinism / golden-replay test harness |
| [`byte-casino`](https://github.com/TerraByte-Dev/terrabyte-arcade-games/tree/main/byte-casino) | A single-`server.js` shape + a generic turn/phase Table Engine |
| [`gauntlet-of-the-mad-byte`](https://github.com/TerraByte-Dev/terrabyte-arcade-games/tree/main/gauntlet-of-the-mad-byte) | A larger co-op sim with a big headless smoke-test suite |

Use them as **references**, not as a fork base — start your own game from this kit.

## Good to know

- The HOME overlay (`/__arcade/home.js`) only exists on the live arcade — locally it
  **404s, which is expected**. Your game must boot fine without it, and every
  `window.__arcadeHome?.…` call must be guarded with `?.`.
- Keep it **small and multiplayer-friendly** — this arcade is for a handful of friends
  playing together. Browser games only (no large video streaming).
- Questions about the rules? Ask your agent to read the relevant blueprint — that's what
  they're for.

Have fun. Make something fun to play with friends. 🕹️
