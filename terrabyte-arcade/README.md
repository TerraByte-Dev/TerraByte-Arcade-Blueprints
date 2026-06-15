# terrabyte-arcade

Cross-agent toolkit for making a browser game compatible with the [Terrabyte Arcade](../README.md).

Works with Claude Code, Codex, Cursor, Aider — any AI coding agent that can read markdown and run shell commands. Also works just fine for humans.

## What this is

A small, opinionated contract + CLI that lets anyone go from "I have a browser game" to "my game runs on `<id>.terrabyte.vip`" with a single command and a few minutes of manual Cloudflare clicks.

**You get:**
- A clear, enforceable contract for what makes a game "arcade-compatible" ([`spec/CONTRACT.md`](./spec/CONTRACT.md))
- A Node CLI (`bin/cli.mjs`) that scaffolds, verifies, and integrates games
- Dockerfile templates for common stacks ([`templates/`](./templates/))
- A JSON Schema for the manifest entry ([`spec/manifest.schema.json`](./spec/manifest.schema.json))
- An [`AGENTS.md`](./AGENTS.md) file that AI agents auto-discover and follow

## Quick start

### For the friend who built a game

Tell your AI agent:

> Read the contract at `terrabyte-arcade/spec/CONTRACT.md` and the agent instructions at `terrabyte-arcade/AGENTS.md`, then make my game in `./my-game/` arcade-compatible. When done, run `node terrabyte-arcade/bin/cli.mjs verify ./my-game/` and fix anything it flags.

When `verify` exits 0, send your game to the arcade operator (git URL or zip).

### For the arcade operator (running the arcade)

When a friend sends you their game:

```bash
# Drop the game into the arcade
cp -r ~/downloads/friends-game home-arcade/games/their-game

# Integrate it
cd home-arcade
node terrabyte-arcade/bin/cli.mjs add games/their-game

# Follow the printed manual steps (Cloudflare hostname + docker compose up)
```

### CLI commands

```
terrabyte-arcade init <id>      Scaffold a new game directory from a template
terrabyte-arcade add <path>     Integrate an existing game directory into the arcade
terrabyte-arcade verify <path>  Audit a game against the contract; exit 0 if compatible
terrabyte-arcade list           List games currently in the arcade
terrabyte-arcade --help         Full usage
```

## Layout

```
terrabyte-arcade/
├── README.md                    — you are here
├── AGENTS.md                    — instructions for AI agents (agents.md convention)
├── package.json                 — declares the `terrabyte-arcade` CLI binary
├── bin/
│   └── cli.mjs                  — the CLI (pure Node, no deps)
├── spec/
│   ├── CONTRACT.md              — source-of-truth technical contract
│   └── manifest.schema.json     — JSON Schema for manifest entries
└── templates/
    ├── vite-static/             — Vite SPA → nginx:alpine
    ├── node-ws/                 — Node WebSocket server + static client
    └── plain-html/              — Static HTML, no build step
```

## Design choices

- **Zero npm dependencies.** The CLI uses only Node built-ins (`node:fs`, `node:path`, `node:readline`). No install step. Runs on Node 18+.
- **Idempotent.** Running `add` twice on the same game updates rather than duplicates.
- **Cross-agent.** The contract and templates live in markdown + plain files. Any agent that reads files and runs shell commands can use this.
- **AGENTS.md follows [agents.md](https://agents.md/)** — a community convention many agents (Codex, Cursor, etc.) auto-discover.

## See also

- [`spec/CONTRACT.md`](./spec/CONTRACT.md) — what makes a game arcade-compatible
- [`AGENTS.md`](./AGENTS.md) — instructions for AI agents
- [`../blueprints/01-the-game-contract.md`](../blueprints/01-the-game-contract.md) — the readable teaching version of the contract
