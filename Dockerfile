# Heroic 4e API — Cloud Run container
# Multi-stage build: install deps + compile TS, then run lean image

FROM node:22-slim AS builder

WORKDIR /app

# Copy package files for all workspaces
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY packages/server/package.json packages/server/
COPY packages/db/package.json packages/db/

# Install all deps
RUN npm ci --workspace=packages/server --workspace=packages/shared --workspace=packages/db --include-workspace-root

# Copy source
COPY packages/shared/ packages/shared/
COPY packages/server/ packages/server/
COPY packages/db/ packages/db/
COPY tsconfig.json ./

# ── Production image ──
FROM node:22-slim

WORKDIR /app

# Copy everything from builder (deps + source)
# tsx handles TypeScript at runtime — no build step needed
COPY --from=builder /app ./

# Cloud Run sets PORT env var
ENV NODE_ENV=production
EXPOSE 8080

CMD ["node", "--import", "tsx", "packages/server/src/server.ts"]
