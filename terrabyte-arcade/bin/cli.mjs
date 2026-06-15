#!/usr/bin/env node
// terrabyte-arcade — cross-agent CLI for adding games to the home arcade.
// Zero npm dependencies. Pure Node built-ins. Requires Node >= 18.

import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync, statSync, copyFileSync } from "node:fs";
import { join, resolve, dirname, basename, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { createInterface } from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";

// -------------------------- paths --------------------------

const SELF_DIR = dirname(fileURLToPath(import.meta.url));        // …/terrabyte-arcade/bin
const PKG_DIR  = resolve(SELF_DIR, "..");                        // …/terrabyte-arcade
const REPO_ROOT = resolve(PKG_DIR, "..");                        // …/home-arcade
const TEMPLATE_DIR = join(PKG_DIR, "templates");
const SCHEMA_PATH = join(PKG_DIR, "spec", "manifest.schema.json");
const COMPOSE_PATH = join(REPO_ROOT, "config", "docker-compose.yml");
const CADDYFILE_PATH = join(REPO_ROOT, "config", "Caddyfile");
const HUB_MANIFEST_PATH = join(REPO_ROOT, "hub", "public", "manifest.json");

// -------------------------- ansi (degrades gracefully) --------------------------

const isTTY = process.stdout.isTTY;
const c = (code, s) => isTTY ? `\x1b[${code}m${s}\x1b[0m` : s;
const ok    = (s) => c("32", s);
const err   = (s) => c("31", s);
const warn  = (s) => c("33", s);
const dim   = (s) => c("2",  s);
const bold  = (s) => c("1",  s);
const blue  = (s) => c("36", s);

// -------------------------- util --------------------------

function die(msg, code = 1) {
  console.error(err("✗ ") + msg);
  process.exit(code);
}

function isKebabLower(s) {
  return typeof s === "string" && /^[a-z0-9-]+$/.test(s) && s.length <= 40;
}

function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (e) {
    throw new Error(`Failed to read JSON at ${path}: ${e.message}`);
  }
}

function writeJson(path, obj) {
  writeFileSync(path, JSON.stringify(obj, null, 2) + "\n", "utf8");
}

function copyDir(src, dest, transform = null) {
  mkdirSync(dest, { recursive: true });
  for (const entry of readdirSync(src)) {
    const srcPath = join(src, entry);
    const destPath = join(dest, entry);
    if (statSync(srcPath).isDirectory()) {
      copyDir(srcPath, destPath, transform);
    } else if (transform) {
      const content = readFileSync(srcPath, "utf8");
      writeFileSync(destPath, transform(content, entry), "utf8");
    } else {
      copyFileSync(srcPath, destPath);
    }
  }
}

async function ask(rl, question, def = null) {
  const prompt = def === null ? `${question} ` : `${question} ${dim(`[${def}]`)} `;
  const answer = (await rl.question(prompt)).trim();
  return answer === "" && def !== null ? def : answer;
}

// -------------------------- minimal JSON Schema validation --------------------------
// Tiny subset of draft-07: required, type, pattern, minLength, maxLength,
// minimum, maximum, additionalProperties:false, items, enum.

function validateAgainstSchema(value, schema, path = "$") {
  const errors = [];

  if (schema.type) {
    const want = Array.isArray(schema.type) ? schema.type : [schema.type];
    let got;
    if (Array.isArray(value)) got = "array";
    else if (value === null) got = "null";
    else if (typeof value === "number") got = Number.isInteger(value) ? "integer" : "number";
    else got = typeof value;
    // "integer" satisfies "number" too (JSON Schema semantics)
    const okType =
      want.includes(got) ||
      (got === "integer" && want.includes("number"));
    if (!okType) {
      errors.push(`${path}: expected type ${want.join("|")}, got ${got}`);
      return errors;
    }
  }

  if (schema.type === "string" || typeof value === "string") {
    if (schema.pattern && !new RegExp(schema.pattern).test(value)) {
      errors.push(`${path}: does not match pattern ${schema.pattern}`);
    }
    if (schema.minLength != null && value.length < schema.minLength) {
      errors.push(`${path}: shorter than minLength ${schema.minLength}`);
    }
    if (schema.maxLength != null && value.length > schema.maxLength) {
      errors.push(`${path}: longer than maxLength ${schema.maxLength}`);
    }
  }

  if (schema.type === "integer" || (schema.type === "number" && Number.isInteger(value))) {
    if (typeof value !== "number" || !Number.isFinite(value)) {
      errors.push(`${path}: not a number`);
    } else {
      if (schema.type === "integer" && !Number.isInteger(value)) errors.push(`${path}: not an integer`);
      if (schema.minimum != null && value < schema.minimum) errors.push(`${path}: below minimum ${schema.minimum}`);
      if (schema.maximum != null && value > schema.maximum) errors.push(`${path}: above maximum ${schema.maximum}`);
    }
  }

  if (schema.type === "object" || (typeof value === "object" && value && !Array.isArray(value))) {
    if (Array.isArray(schema.required)) {
      for (const key of schema.required) {
        if (!(key in value)) errors.push(`${path}: missing required field "${key}"`);
      }
    }
    if (schema.additionalProperties === false && schema.properties) {
      for (const key of Object.keys(value)) {
        if (!(key in schema.properties)) errors.push(`${path}: unexpected property "${key}"`);
      }
    }
    if (schema.properties) {
      for (const [key, sub] of Object.entries(schema.properties)) {
        if (key in value) errors.push(...validateAgainstSchema(value[key], sub, `${path}.${key}`));
      }
    }
  }

  if (schema.type === "array" && Array.isArray(value) && schema.items) {
    if (schema.maxItems != null && value.length > schema.maxItems) {
      errors.push(`${path}: more than maxItems ${schema.maxItems}`);
    }
    value.forEach((v, i) => {
      errors.push(...validateAgainstSchema(v, schema.items, `${path}[${i}]`));
    });
  }

  return errors;
}

function loadManifestSchema() {
  return readJson(SCHEMA_PATH);
}

// -------------------------- core ops --------------------------

function listGames() {
  if (!existsSync(HUB_MANIFEST_PATH)) {
    console.log(dim("hub/public/manifest.json does not exist yet"));
    return;
  }
  const m = readJson(HUB_MANIFEST_PATH);
  if (!Array.isArray(m.games) || m.games.length === 0) {
    console.log(dim("No games in the manifest yet"));
    return;
  }
  console.log(bold("Games in the arcade:\n"));
  for (const g of m.games) {
    console.log(`  ${ok("●")} ${bold(g.title)} ${dim(`(${g.id})`)} → ${blue(`${g.subdomain}.terrabyte.vip`)}  ${dim(g.players ? `[${g.players} players]` : "")}`);
  }
  console.log();
}

function verifyGame(gameDir) {
  const issues = [];
  const ok_ = (msg) => console.log(`  ${ok("✓")} ${msg}`);
  const bad = (msg) => { issues.push(msg); console.log(`  ${err("✗")} ${msg}`); };
  const note = (msg) => console.log(`  ${warn("!")} ${msg}`);

  console.log(bold(`\nVerifying ${gameDir}\n`));

  // ---- Dockerfile ----
  const dfPath = join(gameDir, "Dockerfile");
  if (!existsSync(dfPath)) {
    bad("Dockerfile is missing");
  } else {
    const df = readFileSync(dfPath, "utf8");
    if (!/^\s*EXPOSE\s+3000\b/m.test(df)) bad("Dockerfile is missing `EXPOSE 3000`");
    else ok_("Dockerfile EXPOSEs 3000");

    if (/\bFROM\s+\w+:latest\b/i.test(df)) note("Dockerfile uses a :latest tag — pin a version for reproducible builds");
    if (!/-alpine\b/.test(df) && !/distroless/.test(df)) note("Dockerfile is not Alpine-based — image will be larger than necessary");
  }

  // ---- .dockerignore ----
  const diPath = join(gameDir, ".dockerignore");
  if (!existsSync(diPath)) {
    bad(".dockerignore is missing");
  } else {
    const di = readFileSync(diPath, "utf8");
    const needs = ["node_modules", ".git"];
    const missing = needs.filter((n) => !new RegExp(`^${n}\\b`, "m").test(di));
    if (missing.length) bad(`.dockerignore should exclude: ${missing.join(", ")}`);
    else ok_(".dockerignore covers the basics");
  }

  // ---- terrabyte-arcade.json ----
  const tbPath = join(gameDir, "terrabyte-arcade.json");
  let manifestEntry = null;
  if (!existsSync(tbPath)) {
    bad("terrabyte-arcade.json is missing");
  } else {
    try {
      manifestEntry = readJson(tbPath);
      const schema = loadManifestSchema();
      const errs = validateAgainstSchema(manifestEntry, schema);
      if (errs.length) {
        bad(`terrabyte-arcade.json fails schema:\n      - ${errs.join("\n      - ")}`);
      } else if (manifestEntry.id === "REPLACE-ME" || manifestEntry.title === "REPLACE ME") {
        bad("terrabyte-arcade.json still has placeholder REPLACE-ME values");
      } else {
        ok_(`terrabyte-arcade.json validates (id=${manifestEntry.id})`);
      }
    } catch (e) {
      bad(`terrabyte-arcade.json is invalid JSON: ${e.message}`);
    }
  }

  // ---- WS URL audit ----
  const findFiles = (dir, exts, depth = 4) => {
    if (depth < 0 || !existsSync(dir)) return [];
    let out = [];
    for (const entry of readdirSync(dir)) {
      if (entry === "node_modules" || entry === ".git" || entry === "dist" || entry === "build") continue;
      const p = join(dir, entry);
      const st = statSync(p);
      if (st.isDirectory()) out.push(...findFiles(p, exts, depth - 1));
      else if (exts.some((e) => entry.endsWith(e))) out.push(p);
    }
    return out;
  };

  const codeFiles = findFiles(gameDir, [".js", ".ts", ".tsx", ".jsx", ".html"]);
  const wsBadPatterns = [
    /new\s+WebSocket\s*\(\s*['"`]ws:\/\/localhost/,
    /new\s+WebSocket\s*\(\s*['"`]ws:\/\/127\.0\.0\.1/,
    /new\s+WebSocket\s*\(\s*['"`]ws:\/\/192\.168\./,
    /io\s*\(\s*['"`]http:\/\/localhost/,
  ];
  const offenders = [];
  for (const f of codeFiles) {
    const text = readFileSync(f, "utf8");
    if (wsBadPatterns.some((re) => re.test(text))) offenders.push(relative(gameDir, f));
  }
  if (offenders.length) {
    bad(`Hardcoded WebSocket/HTTP URLs found in: ${offenders.join(", ")}\n      Use \`\${location.protocol === 'https:' ? 'wss' : 'ws'}://\${location.host}\` instead.`);
  } else if (codeFiles.length) {
    ok_("No hardcoded localhost WebSocket URLs found");
  }

  // ---- Wii HOME overlay (warning only) ----
  const indexFiles = codeFiles.filter((f) => basename(f) === "index.html");
  const hasOverlay = indexFiles.some((f) => readFileSync(f, "utf8").includes("/__arcade/home.js"));
  if (hasOverlay) {
    ok_("index.html loads the Wii HOME overlay (/__arcade/home.js)");
  } else {
    note(`No index.html references /__arcade/home.js — add to the served index.html:\n      <script src="/__arcade/home.js" defer></script>\n      (the Wii HOME overlay; the /__arcade/* route comes free via the Caddy 'arcade_home' snippet)`);
  }

  console.log();
  if (issues.length) {
    console.log(err(`Verify failed: ${issues.length} issue(s) above.`));
    process.exit(1);
  } else {
    console.log(ok("Verify passed. Game is arcade-compatible."));
    if (manifestEntry) console.log(dim(`Ready to be integrated with: terrabyte-arcade add ${gameDir}`));
  }
}

async function initGame(idArg) {
  const rl = createInterface({ input, output });
  try {
    let id = idArg;
    while (!isKebabLower(id)) {
      id = await ask(rl, "Game id (lowercase, kebab-case):");
      if (!isKebabLower(id)) console.log(err("  id must match ^[a-z0-9-]+$ and be ≤ 40 chars"));
    }

    const title = await ask(rl, "Display title:", id);
    const subdomain = await ask(rl, "Subdomain:", id);
    const players = await ask(rl, "Player count display (e.g. 1, 2, 1-4):", "1");
    const memLimitMbStr = await ask(rl, "Memory limit (MB):", "128");
    const memLimitMb = parseInt(memLimitMbStr, 10) || 128;

    console.log(`\nPick a template:\n  1) vite-static — Vite/Phaser/webpack SPA → nginx\n  2) node-ws     — Node WebSocket server + static client\n  3) plain-html  — Just static HTML, no build step`);
    let template = "";
    while (!["vite-static", "node-ws", "plain-html", "1", "2", "3"].includes(template)) {
      template = (await ask(rl, "Template (1/2/3 or name):", "1")).trim();
    }
    template = { "1": "vite-static", "2": "node-ws", "3": "plain-html" }[template] ?? template;

    const source = await ask(rl, "Source repo URL (optional):", "");

    const dest = join(REPO_ROOT, "games", id);
    if (existsSync(dest)) die(`games/${id} already exists — refusing to overwrite.`);

    console.log(dim(`\nCopying template '${template}' → ${dest}\n`));
    copyDir(join(TEMPLATE_DIR, template), dest);

    // Patch the manifest entry
    const entry = {
      id,
      title,
      subdomain,
      thumbnail: `/assets/games/${id}.svg`,
      players,
      tags: [],
      memLimitMb,
    };
    if (source) entry.source = source;
    writeJson(join(dest, "terrabyte-arcade.json"), entry);

    console.log(ok(`✓ Scaffolded games/${id}`));
    console.log(dim(`\nNext steps:`));
    console.log(`  1. Drop your game source into games/${id}/ (alongside the Dockerfile)`);
    console.log(`  2. Adjust the Dockerfile if your build output isn't at dist/`);
    console.log(`  3. Run: ${bold(`node terrabyte-arcade/bin/cli.mjs verify games/${id}`)}`);
    console.log(`  4. When verify passes: ${bold(`node terrabyte-arcade/bin/cli.mjs add games/${id}`)}`);
  } finally {
    rl.close();
  }
}

function addGame(gameDir) {
  const tbPath = join(gameDir, "terrabyte-arcade.json");
  if (!existsSync(tbPath)) die(`No terrabyte-arcade.json found at ${tbPath}. Run 'init' or write one matching the schema.`);
  const entry = readJson(tbPath);

  // Validate before touching anything
  const errs = validateAgainstSchema(entry, loadManifestSchema());
  if (errs.length) die(`terrabyte-arcade.json fails schema:\n  - ${errs.join("\n  - ")}`);
  if (entry.id === "REPLACE-ME") die("terrabyte-arcade.json has placeholder values — fill them in first.");

  const memMb = entry.memLimitMb ?? 256;

  // ---- 1. Append to docker-compose.yml ----
  if (existsSync(COMPOSE_PATH)) {
    let compose = readFileSync(COMPOSE_PATH, "utf8");
    if (compose.includes(`\n  ${entry.id}:`)) {
      console.log(warn(`! Service '${entry.id}' already exists in docker-compose.yml — skipping append`));
    } else {
      const block = `\n  ${entry.id}:\n    build: ./games/${entry.id}\n    container_name: ${entry.id}\n    restart: unless-stopped\n    networks:\n      - arcade-net\n    mem_limit: ${memMb}m\n`;
      // Insert before the top-level "networks:" key, or append if not found
      const insertAt = compose.search(/^networks:/m);
      if (insertAt >= 0) {
        compose = compose.slice(0, insertAt) + block + "\n" + compose.slice(insertAt);
      } else {
        compose = compose.trimEnd() + "\n" + block;
      }
      writeFileSync(COMPOSE_PATH, compose, "utf8");
      console.log(ok(`✓ Appended '${entry.id}' service to ${relative(REPO_ROOT, COMPOSE_PATH)}`));
    }
  } else {
    console.log(warn(`! ${relative(REPO_ROOT, COMPOSE_PATH)} not found — skipping compose update`));
  }

  // ---- 2. Append to Caddyfile ----
  if (existsSync(CADDYFILE_PATH)) {
    let caddy = readFileSync(CADDYFILE_PATH, "utf8");
    if (caddy.includes(`${entry.subdomain}.terrabyte.vip:80`)) {
      console.log(warn(`! Route '${entry.subdomain}.terrabyte.vip' already exists in Caddyfile — skipping append`));
    } else {
      const block = `\n${entry.subdomain}.terrabyte.vip:80 {\n    import arcade_home\n    reverse_proxy ${entry.id}:3000\n}\n`;
      caddy = caddy.trimEnd() + "\n" + block;
      writeFileSync(CADDYFILE_PATH, caddy, "utf8");
      console.log(ok(`✓ Appended '${entry.subdomain}' route to ${relative(REPO_ROOT, CADDYFILE_PATH)}`));
    }
  } else {
    console.log(warn(`! ${relative(REPO_ROOT, CADDYFILE_PATH)} not found — skipping Caddyfile update`));
  }

  // ---- 3. Update hub manifest ----
  if (existsSync(HUB_MANIFEST_PATH)) {
    const hub = readJson(HUB_MANIFEST_PATH);
    if (!Array.isArray(hub.games)) hub.games = [];
    const existingIdx = hub.games.findIndex((g) => g.id === entry.id);
    if (existingIdx >= 0) {
      hub.games[existingIdx] = entry;
      console.log(ok(`✓ Updated '${entry.id}' in ${relative(REPO_ROOT, HUB_MANIFEST_PATH)}`));
    } else {
      hub.games.push(entry);
      console.log(ok(`✓ Appended '${entry.id}' to ${relative(REPO_ROOT, HUB_MANIFEST_PATH)}`));
    }
    writeJson(HUB_MANIFEST_PATH, hub);
  } else {
    console.log(warn(`! ${relative(REPO_ROOT, HUB_MANIFEST_PATH)} not found — skipping hub manifest update`));
  }

  // ---- 4. Print manual follow-ups ----
  console.log(`\n${bold("Manual steps remaining:")}`);
  console.log(`  1. Drop a thumbnail at ${dim(`hub/public${entry.thumbnail}`)} if it doesn't exist yet.`);
  console.log(`  2. In Cloudflare Tunnel dashboard:`);
  console.log(`       ${blue("https://one.dash.cloudflare.com")} → Networks → Tunnels → home-arcade → Public Hostnames → Add`);
  console.log(`       Subdomain: ${bold(entry.subdomain)}   Domain: terrabyte.vip   Type: HTTP   URL: localhost:80`);
  console.log(`  3. On the mini PC: ${bold("cd ~/arcade && docker compose up -d --build")}`);
  console.log(`\n  Then: ${blue(`https://${entry.subdomain}.terrabyte.vip`)}`);
}

// -------------------------- CLI dispatch --------------------------

function printHelp() {
  console.log(`${bold("terrabyte-arcade")} — manage games in the Terrabyte Arcade

${bold("Usage:")}
  terrabyte-arcade init <id>       Scaffold a new game from a template
  terrabyte-arcade add <path>      Integrate an existing game directory
  terrabyte-arcade verify <path>   Audit a game against the contract
  terrabyte-arcade list            List games in the arcade manifest
  terrabyte-arcade --help          Show this help

${bold("Examples:")}
  terrabyte-arcade init my-puzzle
  terrabyte-arcade verify games/four-ponq
  terrabyte-arcade add games/four-ponq

${bold("Docs:")}
  Contract:    ${blue("terrabyte-arcade/spec/CONTRACT.md")}
  Agent guide: ${blue("terrabyte-arcade/AGENTS.md")}
`);
}

async function main() {
  const [, , cmd, ...rest] = process.argv;
  switch (cmd) {
    case "init":
      if (!rest[0]) die("Usage: terrabyte-arcade init <id>");
      await initGame(rest[0]);
      break;
    case "add":
      if (!rest[0]) die("Usage: terrabyte-arcade add <path-to-game-dir>");
      addGame(resolve(rest[0]));
      break;
    case "verify":
      if (!rest[0]) die("Usage: terrabyte-arcade verify <path-to-game-dir>");
      verifyGame(resolve(rest[0]));
      break;
    case "list":
      listGames();
      break;
    case undefined:
    case "-h":
    case "--help":
    case "help":
      printHelp();
      break;
    default:
      die(`Unknown command: ${cmd}\nRun terrabyte-arcade --help`);
  }
}

main().catch((e) => die(e.message ?? String(e)));
