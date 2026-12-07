# =============================================================================
# agents-devtools standalone Docker image
#
# Runs the HTTP server without Electron, serving the full UI over HTTP.
# Kiri, Docker Desktop, Colima and any Docker Engine API runtime work unchanged.
#
# Build:  docker build -t agents-devtools .
# Run:    docker run --rm -p 3456:3456 \
#           -v "$HOME/.claude:/data/.claude:ro" \
#           -v "$HOME/.codex:/data/.codex:ro" \
#           -v "$CHAT_ON_STEROIDS_DIR:/data/chat-on-steroids:ro" \
#           agents-devtools
# =============================================================================

FROM node:22-slim AS builder

WORKDIR /app

# Enable corepack for pnpm; package.json pins the exact pnpm version.
RUN corepack enable

# Install dependencies first (better layer caching)
COPY package.json pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile

# Copy source and build
COPY . .
RUN pnpm standalone:build

# =============================================================================
# Production stage — minimal image with only the built output
# =============================================================================
FROM node:22-slim

LABEL org.opencontainers.image.title="agents-devtools" \
      org.opencontainers.image.description="Local-first, read-only session debugger for coding agents" \
      org.opencontainers.image.source="https://github.com/Alot1z/agents-devtools" \
      org.opencontainers.image.licenses="MIT"

WORKDIR /app

# Enable corepack for pnpm
RUN corepack enable

# Copy package files and install production-only dependencies
# (fastify, @fastify/cors, @fastify/static are externalized from the bundle)
COPY --from=builder /app/package.json /app/pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile --prod

# Copy built standalone server and renderer output
COPY --from=builder /app/dist-standalone ./dist-standalone
COPY --from=builder /app/out/renderer ./out/renderer

# Data roots are mounted by compose. Keep the image readable by the non-root
# runtime user; configuration writes are intentionally limited to mounted data.
RUN mkdir -p /data/.claude /data/.codex /data/chat-on-steroids \
    && chown -R node:node /app /data

ENV NODE_ENV=production
ENV CLAUDE_ROOT=/data/.claude
ENV CODEX_HOME=/data/.codex
ENV CHAT_ON_STEROIDS_HOME=/data/chat-on-steroids
ENV HOST=0.0.0.0
ENV PORT=3456

EXPOSE 3456

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3456) + '/api/version').then(r => { if (!r.ok) process.exit(1); }).catch(() => process.exit(1));"

USER node

CMD ["node", "dist-standalone/index.cjs"]
