# syntax=docker/dockerfile:1

FROM node:22-alpine AS builder
WORKDIR /app

# Native build toolchain for SQLite / tree-sitter modules
RUN apk add --no-cache python3 make g++

COPY package.json package-lock.json ./
COPY packages/dictionary/package.json ./packages/dictionary/package.json
COPY packages/cli/package.json ./packages/cli/package.json
COPY packages/ui/package.json ./packages/ui/package.json

RUN npm ci

COPY tsconfig.json ./
COPY packages ./packages

RUN npm run build

FROM node:22-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV PORT=3100
ENV HOST=0.0.0.0
ENV ESC_REQUIRE_LIVE_BILLING=true

RUN apk add --no-cache wget

COPY --from=builder --chown=node:node /app/package.json /app/package-lock.json ./
COPY --from=builder --chown=node:node /app/node_modules ./node_modules
COPY --from=builder --chown=node:node /app/packages/dictionary/package.json ./packages/dictionary/package.json
COPY --from=builder --chown=node:node /app/packages/dictionary/dist ./packages/dictionary/dist
COPY --from=builder --chown=node:node /app/packages/cli/package.json ./packages/cli/package.json
COPY --from=builder --chown=node:node /app/packages/cli/dist ./packages/cli/dist
COPY --from=builder --chown=node:node /app/packages/cli/ui-dist ./packages/cli/ui-dist

RUN mkdir -p /app/.esc && chown -R node:node /app/.esc

USER node
EXPOSE 3100

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3100/api/health || exit 1

CMD ["node", "packages/cli/dist/index.mjs", "serve", "--host", "0.0.0.0", "--port", "3100"]
