# Template: plain-html

For a game that's just `index.html` + assets — no bundler, no server, no build step.

## How it works

- `nginx:alpine` serves your game directory at port 3000. That's it.
- Final image: ~20 MB.

## What your game needs

- An `index.html` at the root of the game directory.
- Any assets (JS, CSS, images, sounds) reachable via relative paths from `index.html`.

## Wii HOME overlay (required)

Your `index.html` must include:

```html
<script src="/__arcade/home.js" defer></script>
```

The arcade serves this path on every game subdomain — don't host the file yourself. It adds the Wii HOME menu (Esc / floating HOME button). Optionally pause on the `arcade:home-open` window event and resume on `arcade:home-close`. See `docs/arcade-menu-integration.md` for the HOME menu + the optional `registerGameMenu` API.

## Memory budget

Tiny. Default 64 MB.
