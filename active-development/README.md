# active-development

**Build your game here** — one folder per game, named with its final **kebab-case id**
(e.g. `space-byte-duel/`). That id becomes the subdomain (`space-byte-duel.terrabyte.vip`),
the container name, and this folder name, so pick it once and keep it.

## Get going
Open the kit in Claude Code or `codex --yolo` and say *"build a game called `<id>`"* —
the agent follows [`../AGENTS.md`](../AGENTS.md): it picks a stack template from
[`../terrabyte-arcade/templates/`](../terrabyte-arcade/templates/), wires the HOME overlay,
and keeps you contract-compliant.

A finished game folder usually looks like:
```
active-development/<id>/
├── Dockerfile              — from a template; EXPOSE 3000
├── .dockerignore           — node_modules, .git, dist, .env*
├── terrabyte-arcade.json   — the manifest entry (+ the info block)
├── index.html              — includes <script src="/__arcade/home.js" defer></script>
├── src/ (or public/)       — your game
└── README.md               — controls, credits
```

## Check yourself
```sh
node ../terrabyte-arcade/bin/cli.mjs verify <id>
```
Exit 0 = ready to submit ([`../SUBMIT.md`](../SUBMIT.md)).

> The `/__arcade/home.js` overlay 404s when you run locally — that's expected. Your game
> must boot fine without it, and every `window.__arcadeHome?.…` call must be guarded.
