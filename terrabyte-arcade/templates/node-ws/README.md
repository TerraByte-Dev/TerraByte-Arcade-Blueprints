# Template: node-ws

For real-time multiplayer games: a Node server that handles WebSocket connections AND serves the static client.

## How it works

- Stage 1 (`node:20-alpine`) installs all deps and runs your client build (uncomment the `RUN npm run build` line).
- Stage 2 (`node:20-alpine`) keeps only production deps + the built artifacts.
- Server runs as `node server.js`, binds `0.0.0.0:3000`, serves both HTTP and WS on the same port.
- Final image: ~80 MB (most of that is `node_modules`).

## What your game needs

- A `server.js` (or rename the `CMD` line) that:
  - Binds to `0.0.0.0` (not `localhost`) on port from `process.env.PORT ?? 3000`.
  - Serves your client static files (from `public/` or wherever — adjust the `COPY` line).
  - Upgrades WebSocket connections on the same port (use `ws` or `socket.io` and attach to your HTTP server).
- Client JS that constructs WebSocket URLs from `location.host`:
  ```js
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  const ws = new WebSocket(`${proto}://${location.host}/<your-ws-path>`);
  ```

## Wii HOME overlay (required)

Your served client `index.html` must include:

```html
<script src="/__arcade/home.js" defer></script>
```

The arcade serves this path on every game subdomain — don't bundle or host the file yourself, and don't route `/__arcade/*` in your server. It adds the Wii HOME menu (Esc / floating HOME button). Optionally pause on the `arcade:home-open` window event and resume on `arcade:home-close`. See `docs/arcade-menu-integration.md` for the HOME menu + the optional `registerGameMenu` API.

## Memory budget

Default 256 MB. WebSocket servers with a handful of concurrent rooms fit easily. Bump if your game holds large state per room.
