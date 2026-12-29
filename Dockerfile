FROM node:22-slim AS build
WORKDIR /app

COPY package.json package-lock.json ./
COPY core/package.json core/package.json
COPY web/package.json web/package.json
RUN npm ci

COPY . .
RUN npm run build && npm prune --omit=dev

FROM node:22-slim AS runtime
WORKDIR /app

ENV NODE_ENV=production \
    VITALCTL_HOST=0.0.0.0 \
    VITALCTL_PORT=4789 \
    VITALCTL_DB=/data/health.db \
    VITALCTL_STATUS_FILE=/data/status.json \
    VITALCTL_WHOOP_DIR=/data/whoop-export

COPY --from=build /app/package.json /app/package-lock.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/core/package.json ./core/package.json
COPY --from=build /app/core/dist ./core/dist
COPY --from=build /app/web/dist ./web/dist
COPY --from=build /app/demo ./demo

RUN mkdir -p /data/whoop-export /data/backups && chown -R node:node /data /app
USER node

EXPOSE 4789
VOLUME ["/data"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:4789/api/health').then((r)=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "core/dist/index.js"]
