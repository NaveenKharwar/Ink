# The web app, served by Caddy, which also passes /api to the API.
# Build from the repo root: docker build -f apps/web/Dockerfile .
FROM --platform=$BUILDPLATFORM node:20-slim AS build
RUN npm install -g pnpm@12.6.0
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages/schemas/package.json packages/schemas/
RUN pnpm install --frozen-lockfile --filter @ink/web...
COPY tsconfig.base.json ./
COPY packages/schemas packages/schemas
COPY apps/web apps/web
RUN pnpm --filter @ink/schemas build && pnpm --filter @ink/web build

FROM caddy:2.10-alpine
ARG INK_VERSION=development
COPY apps/web/Caddyfile /etc/caddy/Caddyfile
COPY apps/web/Caddyfile.trusted /etc/caddy/Caddyfile.trusted
COPY --from=build /app/apps/web/dist /srv
COPY apps/web/entrypoint.sh /usr/local/bin/ink-web-entrypoint
RUN chmod +x /usr/local/bin/ink-web-entrypoint
ENV SITE_ADDRESS=:8080 \
    API_UPSTREAM=api:3001 \
    INK_VERSION=$INK_VERSION
EXPOSE 8080
ENTRYPOINT ["ink-web-entrypoint"]
CMD ["caddy", "run", "--config", "/etc/caddy/Caddyfile", "--adapter", "caddyfile"]
