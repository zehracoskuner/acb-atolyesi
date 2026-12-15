FROM node:22.23.2-bookworm-slim@sha256:48e4b67d85f87bd551df43704e24d252f56cc5f8e9718841aace50f19948f0f9 AS base
WORKDIR /app
ENV NODE_ENV=production

FROM base AS verified
COPY backend/package.json backend/package-lock.json ./backend/
RUN npm ci --prefix backend --omit=dev --no-audit --no-fund

COPY package.json ./package.json
COPY backend/server.js ./backend/server.js
COPY backend/config/ ./backend/config/
COPY backend/controllers/ ./backend/controllers/
COPY backend/middlewares/ ./backend/middlewares/
COPY backend/models/ ./backend/models/
COPY backend/prompts/ ./backend/prompts/
COPY backend/routes/ ./backend/routes/
COPY backend/services/ ./backend/services/
COPY backend/utils/ ./backend/utils/
COPY shared/ ./shared/
COPY scripts/check-backend-release.mjs ./scripts/check-backend-release.mjs
RUN node --experimental-strip-types scripts/check-backend-release.mjs

FROM base AS runtime
COPY --from=verified /app/package.json ./package.json
COPY --from=verified /app/backend/ ./backend/
COPY --from=verified /app/shared/ ./shared/
USER node
RUN test -s /app/backend/server.js && test -s /app/shared/liveWritingEvents.js \
    && node --check /app/backend/server.js
CMD ["node", "--experimental-strip-types", "/app/backend/server.js"]
