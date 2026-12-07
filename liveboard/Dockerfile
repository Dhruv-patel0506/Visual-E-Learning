# LiveBoard: one long-running Node process serves the API, the WebSocket and the built frontend.
FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build && npm prune --omit=dev

# Runtime: the official Python image (the SQL lab sandbox, server/sql_sandbox.py, needs python3 with sqlite3) plus
# the Node binary from the build image (same Debian release, so the same system libraries).
FROM python:3.12-slim-bookworm
COPY --from=build /usr/local/bin/node /usr/local/bin/node
RUN useradd --system --uid 1000 --home-dir /app liveboard
WORKDIR /app
ENV NODE_ENV=production PORT=8080 DATA_DIR=/data TRUST_PROXY=true
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json ./
COPY shared ./shared
COPY server ./server
COPY courses ./courses
COPY demo ./demo
COPY examples ./examples
COPY scripts/admin.ts scripts/check-keys.ts ./scripts/
RUN mkdir -p /data && chown liveboard /data
USER liveboard
EXPOSE 8080
HEALTHCHECK CMD node -e "fetch('http://localhost:8080/api/health').then(r => process.exit(r.ok ? 0 : 1), () => process.exit(1))"
CMD ["node", "server/index.ts"]
