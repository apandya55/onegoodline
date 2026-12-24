# syntax=docker/dockerfile:1
# Built by Render (or by Fly during `fly deploy`); you don't need Docker installed.
# The image holds no data: the library and accounts live in Postgres (DATABASE_URL).

FROM node:22-bookworm-slim AS build
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ ca-certificates && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
# Without this, onnxruntime-node downloads 236 MB of graphics card libraries that nothing here uses.
ENV ONNXRUNTIME_NODE_INSTALL=skip
RUN npm ci
COPY scripts/fetch-model.mjs scripts/
RUN MODEL_CACHE_DIR=/models node scripts/fetch-model.mjs
COPY . .
# scripts/serve.mjs swaps this for the real address when the site starts.
ENV NEXT_TELEMETRY_DISABLED=1 BETTER_AUTH_URL=https://address-set-at-start.invalid
RUN npm run build

FROM node:22-bookworm-slim
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0 \
    REQUIRE_DATABASE_URL=1 \
    MODEL_CACHE_DIR=/models \
    MODEL_OFFLINE=1
COPY --from=build --chown=node:node /models /models
COPY --from=build --chown=node:node /app/.next/standalone ./
COPY --from=build --chown=node:node /app/.next/static ./.next/static
COPY --from=build --chown=node:node /app/public ./public
COPY --from=build --chown=node:node /app/scripts/serve.mjs ./
USER node
EXPOSE 3000
CMD ["node", "serve.mjs"]
