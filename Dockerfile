# Multi-stage production Dockerfile for PhysioSphere-Backend
FROM node:22-slim AS builder

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --include=dev
COPY tsconfig.json ./
COPY src ./src
RUN npm run build
RUN npm prune --omit=dev

FROM node:22-slim AS runner

ENV NODE_ENV=production
WORKDIR /app

RUN groupadd --system --gid 1001 nodejs && \
    useradd --system --uid 1001 --gid nodejs physiosphere

COPY --from=builder --chown=physiosphere:nodejs /app/package.json ./
COPY --from=builder --chown=physiosphere:nodejs /app/node_modules ./node_modules
COPY --from=builder --chown=physiosphere:nodejs /app/dist ./dist

USER physiosphere
EXPOSE 5000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 5000) + '/health/ready').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "dist/server.js"]
