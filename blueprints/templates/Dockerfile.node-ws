# Multi-stage Dockerfile for a Node WebSocket server that also serves static client files.
# Server binds 0.0.0.0:3000 and handles both HTTP (for client assets) and WS upgrade requests.
# Final image ~80 MB. Listens on port 3000.

# ---------- Stage 1: build client (if applicable) ----------
FROM node:20-alpine AS build
WORKDIR /app

COPY package*.json ./
RUN npm ci

COPY . .
# If you have a client build step, uncomment:
# RUN npm run build

# ---------- Stage 2: runtime ----------
FROM node:20-alpine
WORKDIR /app

# Copy only production dependencies + server source
COPY package*.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY --from=build /app/server.js ./server.js
COPY --from=build /app/public ./public
# If your server has a src/ or lib/ dir, add it:
# COPY --from=build /app/src ./src

ENV NODE_ENV=production
ENV PORT=3000

EXPOSE 3000
CMD ["node", "server.js"]
