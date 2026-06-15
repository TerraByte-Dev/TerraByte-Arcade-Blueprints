# Blueprints

How the Terrabyte Arcade works and what makes a game fit in. **You build games; the
arcade owner deploys them** — so wherever these docs mention "deploy", "the operator",
or "the mini PC", that's *background on the owner's side*, not steps you run. Focus on
**01** (the contract) and **02** (the HOME overlay); the rest is there when you need it.

| Doc | What it covers |
|---|---|
| **[01 — The Game Contract](./01-the-game-contract.md)** | The hard rules (port 3000, `0.0.0.0`, `wss`, overlay, no ports, in-memory) + the manifest + *why* each rule exists. **Start here.** |
| **[02 — Wii HOME Menu](./02-wii-home-menu.md)** | Integrating the universal HOME overlay: the script tag, pause/resume on `arcade:home-open/close`, the `Esc`=arcade / `M`=yours keybind contract. |
| **[04 — Multiplayer Blueprint](./04-multiplayer-blueprint.md)** | Building real-time multiplayer (authoritative `node-ws` server, pure-sim refactor, `wss://${location.host}/ws`). |
| **[05 — Troubleshooting & Gotchas](./05-troubleshooting-and-gotchas.md)** | Common pitfalls (stale page, missing overlay, WS URL mistakes). Some entries are about the live server (owner-side) — skim past those. |
| **[06 — Session Layer](./06-session-layer.md)** | Spectate → jump-in, ready countdowns, presence — the multiplayer "lobby" niceties (read after 04). |
| **[07 — Player Data & Persistence](./07-player-data-and-persistence.md)** | How durable per-player data works (the arcade's data layer) vs. in-memory state. |

The canonical, enforceable contract lives in
[`../terrabyte-arcade/spec/CONTRACT.md`](../terrabyte-arcade/spec/CONTRACT.md) — when a
blueprint and the spec disagree, the spec wins. Run
`node ../terrabyte-arcade/bin/cli.mjs verify <your-game>` to check yourself against it.

## Worked examples

Five finished, contract-compliant games are published as public worked examples — read
them alongside these docs:
**[TerraByte-Dev/terrabyte-arcade-games](https://github.com/TerraByte-Dev/terrabyte-arcade-games)**.
`necrobyte-rivals` is the richest multiplayer / netcode reference (used throughout **04**
and **05**); `terrabyte-sports` shows the **06** session layer + **07** profile-name
adoption; `platform-byte-racing` shows determinism / golden-replay testing.
