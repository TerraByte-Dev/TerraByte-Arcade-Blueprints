# 02 — The Wii HOME Menu

> How the shared **Wii HOME overlay** — the arcade's universal pause +
> navigation surface — works, and exactly how a new game wires into it.

This blueprint is the *how*. The *that* (a game **must** include the overlay and
**must** pause on it) is hard rules 8–9 in
**[The Game Contract](./01-the-game-contract.md)**. If your game does real-time
multiplayer, also read the networked-multiplayer blueprint
([`04-multiplayer-blueprint.md`](./04-multiplayer-blueprint.md)) — the simulation must keep pausing
correctly when the overlay opens.

---

## What the overlay is, and why it's shared

Every game on `terrabyte.vip` loads **one** small script — `home.js` — that draws
a Wii-style menu on top of the game: blue swoop bands, a live clock, a decorative
P1–P4 Wiimote LED strip, synthesized "blip" sounds, and big rounded buttons. The
point is that **every game feels like it lives on one console** — same pause
screen, same way back to the menu, everywhere.

You don't host or bundle this file. The **hub** container serves it at
`/__arcade/home.js`, and a Caddy rule proxies `/__arcade/*` onto *every* game
subdomain. So the same script is served once and appears on all games. (In the
home-arcade repo the source lives at `hub/public/__arcade/home.js`; the canonical
integration recipe it mirrors is `docs/arcade-menu-integration.md`.)

### Why this delivery method works (one tag, no CORS, no extra auth)

Because the script loads from your game's **own origin**
(`your-game.terrabyte.vip/__arcade/home.js` — *same-origin*, i.e. same scheme +
host as the page), three nice things fall out for free:

- The Cloudflare Access (Google login) session cookie **rides along
  automatically** — no separate sign-in for the overlay.
- **No CORS** (the browser's cross-origin gate) and no cross-domain auth dance.
- The whole client-side cost is **one `defer` script tag**.

### The built-in buttons you get for free

You never register these — they're always present:

| Button | Row | Action |
|---|---|---|
| **Resume** | top, leftmost (primary) | closes the overlay → game resumes |
| **Wii Menu** | bottom | navigates to the hub (`https://terrabyte.vip`) |
| **Reset** | bottom | `location.reload()` |

### The fixed contract (other agents depend on these)

These are stable identifiers the overlay guarantees:

- Root DOM element id: `arcade-home-overlay`
- Window events: `arcade:home-open` / `arcade:home-close`
- Global API: `window.__arcadeHomeOverlay` (alias `window.__arcadeHome`)
- Triggers: **`Esc` always toggles** the overlay (open/close); the backdrop click
  **closes** (= resume). On **touch** devices a floating HOME button (bottom-left)
  also opens it — on keyboard/mouse devices that button is hidden (`Esc` is the way in).
- Theme: the overlay accent **matches the player's hub profile theme** (it fetches
  `/api/profile`) — nothing to wire on your side.

The script is safe to inject twice (guarded), has zero dependencies, and its
sounds are synthesized via Web Audio — no asset files, and nothing errors before
the first user gesture.

---

## The Esc / M rule (one rule, no choice)

There used to be a choice about who owns `Esc`. There isn't anymore:

> **`Esc` is ALWAYS the Wii HOME menu. Your game must never bind `Esc`.**
> If your game needs its own menu (inventory, character select, settings, a pause
> card), **bind it to `M`.**

Why one fixed rule: every game behaves the same, so a player never has to learn
"what does `Esc` do in *this* game." `Esc` = back to the arcade, everywhere.

How it works under the hood (you don't do anything for this):

- The overlay listens for `Esc` in the **capture phase** and consumes it, so your
  game never sees `Esc` at all — no double-handling, no fighting.
- While the overlay is **open**, it swallows *all* keys (including `M`), so your
  own menu can't open underneath it.
- While the overlay is **closed**, every key *except* `Esc` passes straight
  through — so your `M` handler (and all gameplay keys) work normally.

So you bind `M` like any other key and it Just Works:

```js
window.addEventListener("keydown", (e) => {
  if (e.key === "m" || e.key === "M") toggleMyGameMenu();   // never bind Esc
});
```

Two surfaces, cleanly split:

| Key | Opens | Owned by |
|---|---|---|
| `Esc` | the **Wii HOME overlay** (Resume / Wii Menu / Reset + your registered items) | the arcade — never bind it |
| `M` | **your game's own menu**, if you have one | your game |

> **Migrating an older game?** Remove every `Esc` binding *and* the
> `data-esc="off"` attribute (it's retired — `Esc` always opens HOME now), and
> move whatever used to open on `Esc` to `M`. (four-ponq, which used the old
> opt-out, is one of these — see the contract's migration note.)

---

## The 4 things every game MUST do

Do all four and the overlay works. These are the baseline integration.

### 1. Include the overlay script in the served `index.html`

```html
<script src="/__arcade/home.js" defer></script>
```

One tag, no attributes (the old `data-esc` is retired). Put it in the `index.html`
that actually ships (the one in `dist/` or your served directory). `defer` makes
it run after the DOM parses.

### 2. Make `/__arcade/*` resolve on your subdomain (Caddy)

Your game's Caddy block must `import arcade_home`, which proxies `/__arcade/*` to
the hub so the script tag above resolves on `your-game.terrabyte.vip`:

```caddyfile
your-game.terrabyte.vip:80 {
    import arcade_home
    reverse_proxy your-game:3000
}
```

The `terrabyte-arcade` CLI writes this block when you add a game — you generally
don't hand-edit the Caddyfile. (`arcade_home` is a shared snippet defined once at
the top of `config/Caddyfile` in the home-arcade repo; it expands to roughly
`handle /__arcade/* { reverse_proxy hub:3000 }`.)

### 3. Never bind `Esc`; bind `M` for your own menu

`Esc` belongs to the Wii HOME overlay, always — remove every `Esc` binding in your
game. If your game has its own menu (inventory, settings, pause card), open it with
**`M`** instead (see "The Esc / M rule" above).

### 4. Pause on `arcade:home-open`, resume on `arcade:home-close`

The overlay fires two `CustomEvent`s on `window`. Pause your loop, audio, and
timers when it opens; resume when it closes:

```js
window.addEventListener("arcade:home-open",  () => game.pause());
window.addEventListener("arcade:home-close", () => game.resume());
```

The overlay also traps pointer/keyboard events while it's open so they don't leak
to the game — but that is **not** a substitute for pausing. Only your code can
stop your simulation and mute your audio. (For a multiplayer game, "pause" means
stop *rendering/input locally*; the authoritative server keeps ticking — see the
[networked-multiplayer blueprint](./04-multiplayer-blueprint.md).)

---

## The optional game-menu API (`registerGameMenu`)

Beyond the three built-in buttons, a game can add **its own** items to the overlay
— toggles, actions, anything that belongs in a pause menu. Optional: a game with
no registered items just shows `Resume` / `Wii Menu` / `Reset`.

The API lives at `window.__arcadeHomeOverlay` (alias `window.__arcadeHome`) and
**exists from script load**, so you can call it before *or* after the overlay
finishes booting:

```ts
window.__arcadeHomeOverlay.registerGameMenu({ items: MenuItem[] }); // replaces prior items
window.__arcadeHomeOverlay.clearGameMenu();                          // remove this game's items
```

### The `MenuItem` shape

```ts
type MenuItem = {
  id?:            string;             // stable id (optional)
  label?:         string;             // static caption
  getLabel?:      () => string;       // dynamic caption; re-read on every open AND
                                      //   after any select. Wins over `label`.
  onSelect:       (ctx) => void;      // ctx = { close(): void, refresh(): void }
  closeOnSelect?: boolean;            // default false. true => overlay closes
                                      //   (game resumes) after onSelect runs.
  kind?:          "primary" | "default";  // default "default"
  disabled?:      () => boolean;      // re-evaluated on every open; disabled items
                                      //   render dimmed + inert
};
```

### The `ctx` passed to `onSelect`

| Member | What it does |
|---|---|
| `ctx.close()` | Close the overlay (game resumes). Like `closeOnSelect: true`, but you decide at runtime. |
| `ctx.refresh()` | Re-read every dynamic `getLabel()` / `disabled()` and repaint the rows **in place**, without closing. Use it if your `onSelect` changes state another item's label depends on. |

### Behavior you get for free

- **Labels refresh after select.** After any item's `onSelect` runs, the overlay
  re-reads all `getLabel()` / `disabled()` and repaints — so a toggle's caption
  flips (`Bot Fill: On` → `Bot Fill: Off`) **without closing the menu** (unless
  you set `closeOnSelect`).
- **Tiered rows.** Your items land on the **top row**, to the right of `Resume`,
  in registration order. Built-in `Wii Menu` / `Reset` sit on the **bottom** row.
  `Resume` is always first and focused on open.
- **Re-registering replaces.** Calling `registerGameMenu` again swaps your items
  (no duplicates). `clearGameMenu()` removes them (top row falls back to just
  `Resume`).
- **XSS-safe.** Labels are set via `textContent`, never `innerHTML` — arbitrary
  strings in `getLabel()` are safe.
- **Keyboard + a11y.** Tab / arrow keys cycle all enabled buttons across both
  rows in DOM order; `Esc` and backdrop click close (= resume); disabled items
  are skipped.

---

## Copy-paste example

All snippets guard on `window.__arcadeHomeOverlay` existing, so the game still
runs in **local dev** where the hub (and thus `/__arcade/home.js`) is absent —
the `?.` guards just no-op and the game runs without the overlay. (To exercise the
overlay locally, point the script's `data-hub` attribute at your hub dev server,
or test on the deployed subdomain.)

```html
<!-- index.html -->
<script src="/__arcade/home.js" defer></script>
```

```js
// game-integration.js

// 1) Pause/resume on the overlay's events (MUST — baseline rule 4).
window.addEventListener("arcade:home-open",  () => game.pause());   // freeze loop + mute audio
window.addEventListener("arcade:home-close", () => game.resume());  // restore loop + audio

// 2) (Optional) Register this game's own pause-menu items.
let botFill = false;

const botFillItem = {
  id: "bot-fill",
  getLabel: () => `Bot Fill: ${botFill ? "On" : "Off"}`,
  closeOnSelect: false,                 // stay open so the label flips live
  onSelect: () => {
    botFill = !botFill;
    applyBotFill(botFill);              // your game logic
    // No ctx.refresh() needed: the overlay refreshes labels after every select.
  },
};

const restartItem = {
  id: "restart-match",
  label: "Restart Match",
  kind: "primary",
  closeOnSelect: true,                  // overlay closes + game resumes after this
  disabled: () => gameState !== "playing",  // dimmed + inert outside a live match
  onSelect: () => restartMatch(),       // your game logic
};

function registerArcadeMenu() {
  const overlay = window.__arcadeHomeOverlay;
  if (!overlay) return;                 // local dev / overlay not loaded — fine
  overlay.registerGameMenu({ items: [botFillItem, restartItem] });
}

function teardownArcadeMenu() {
  window.__arcadeHomeOverlay?.clearGameMenu();  // on SPA route change / scene swap / hot reload
}

// Call registerArcadeMenu() once your game scene is ready;
// call teardownArcadeMenu() on scene shutdown / destroy.
```

---

## Integration + test checklist

```
Wiring
- [ ] index.html includes <script src="/__arcade/home.js" defer></script> (no data-esc)
- [ ] Caddy block imports arcade_home (the CLI does this on `add`)
- [ ] Removed EVERY Esc binding from the game (the overlay owns Esc, always)
- [ ] The game's own menu (if any) opens on M, not Esc
- [ ] Pause loop + mute audio on "arcade:home-open"; resume both on "arcade:home-close"
- [ ] (optional) registerGameMenu({ items }) after scene boot, guarded on the API
- [ ] (optional) clearGameMenu() on scene teardown

Manual test
- [ ] Esc opens the OVERLAY and the game visibly pauses
- [ ] M opens the game's own menu (if it has one); Esc never does
- [ ] While open, Esc CLOSES the overlay; the overlay accent matches your hub theme
- [ ] On a phone (touch): the floating HOME button is visible and opens the overlay
- [ ] Resume / backdrop click closes the overlay and the game resumes
- [ ] A registered toggle flips its label live without closing the menu
- [ ] A registered "primary" action runs and closes the menu (closeOnSelect)
- [ ] A disabled-when-not-playing item renders dimmed + unclickable
- [ ] Wii Menu navigates to the hub; Reset reloads
- [ ] Works on a phone-tall viewport (buttons stack, nothing clips)
```

---

**Related blueprints:** [The Game Contract](./01-the-game-contract.md) ·
[Networked Multiplayer](./04-multiplayer-blueprint.md)
