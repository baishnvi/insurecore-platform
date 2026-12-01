# syntax=docker/dockerfile:1
# Build context: repository root
FROM node:24-alpine AS build
WORKDIR /app

COPY backend/package.json ./
RUN npm install --no-audit --no-fund

COPY tsconfig.base.json /tsconfig.base.json
COPY backend/tsconfig.json backend/tsconfig.build.json ./
COPY backend/src ./src
COPY backend/migrations ./migrations
RUN npm run build && npm prune --omit=dev

FROM node:24-alpine AS runtime
ENV NODE_ENV=production
WORKDIR /app

RUN addgroup -S app && adduser -S app -G app
COPY --from=build --chown=app:app /app/package.json ./package.json
COPY --from=build --chown=app:app /app/node_modules ./node_modules
COPY --from=build --chown=app:app /app/dist ./dist
COPY --from=build --chown=app:app /app/migrations ./migrations

USER app
EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1:4000/api/v1/health || exit 1

CMD ["node", "dist/server.js"]
