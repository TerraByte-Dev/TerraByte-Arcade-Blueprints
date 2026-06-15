# Template: vite-static

For a single-page-app that builds to a `dist/` folder of static files (Vite, webpack, Parcel, esbuild, plain Phaser+TS, etc.).

## How it works

- Stage 1 (`node:20-alpine`) runs `npm ci && npm run build`. Output expected at `dist/`.
- Stage 2 (`nginx:alpine`) serves `dist/` on port 3000 with SPA fallback (`try_files ... /index.html`).
- Final image: ~25 MB.

## What your game needs

- A `package.json` with a working `build` script.
- A build output at `dist/`. If your tool outputs to `build/` or `out/`, either change your tool's config or edit the Dockerfile's `COPY --from=build /app/dist ...` line.
- No server-side code. This is for client-only games.

## Wii HOME overlay (required)

Your `index.html` (the one that ends up in `dist/`) must include:

```html
<script src="/__arcade/home.js" defer></script>
```

The arcade serves this path on every game subdomain — don't bundle or host the file yourself. It adds the Wii HOME menu (Esc / floating HOME button). Optionally pause on the `arcade:home-open` window event and resume on `arcade:home-close`. See `docs/arcade-menu-integration.md` for the HOME menu + the optional `registerGameMenu` API.

## Memory budget

Static serving is essentially free. Default 128 MB in the manifest is generous.
