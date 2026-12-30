# syntax=docker/dockerfile:1.7
# Web image targets: `dev` (next dev with hot reload, for compose), `build` (the static export) and `runtime` (the
# export behind scripts/serve-static.mjs: what the Cloud runs on Coolify, AUDIT B.119).
# Build from the monorepo root:  docker build -f apps/web/Dockerfile --target runtime .
ARG NODE_IMAGE=node:24-slim@sha256:873f586f3794f52281bd039bf02c048a0be08fde619338f9941bad1eb6b34530

FROM ${NODE_IMAGE} AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH npm_config_store_dir=/pnpm/store CI=true
RUN corepack enable
WORKDIR /repo

FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages/schemas/package.json packages/schemas/
COPY packages/api-client/package.json packages/api-client/
COPY packages/ui-tokens/package.json packages/ui-tokens/
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile --filter "@assettracker/web..."

FROM deps AS build
# Build-time settings of the export (empty = the code's default): the website and the docs site the Help page links
# to, the error tracker of the browser (GlitchTip) and the version it reports (deploy/coolify, ED-97).
ARG NEXT_PUBLIC_SITE_URL=
ARG NEXT_PUBLIC_DOCS_URL=
ARG NEXT_PUBLIC_SENTRY_DSN=
ARG NEXT_PUBLIC_SENTRY_ENVIRONMENT=
ARG NEXT_PUBLIC_WEB_VERSION=
COPY tsconfig.base.json ./
# ui-tokens generates its CSS and TS from the design tokens at build time
COPY docs/design/tokens.json docs/design/tokens.json
# scripts/lib: the Content Security Policy written into every page after `next build` (SR-16); scripts/ci: the i18n and
# RTL checks that unit tests of the app import (next build type-checks them)
COPY scripts scripts
COPY packages packages
COPY apps/web apps/web
RUN pnpm --filter "@assettracker/web..." run build
# `docker build --target build --output type=local,dest=./out .` exports /repo/apps/web/out

FROM build AS dev
ENV NODE_ENV=development
WORKDIR /repo/apps/web
CMD ["pnpm", "dev", "--hostname", "0.0.0.0"]

# ---------------------------------------------------------------- runtime
# The export and the static server only (no node_modules: serve-static.mjs uses Node's own modules). Runs as `node`
# (uid 1000) on port 8080 with a read-only root filesystem (docker-compose.yml `web-static`); nothing is written at
# run time. Settings: API_PROXY_URL (forward /v1 to the api), WEB_FILES_ORIGIN (the object storage's public origin,
# for the CSP), WEB_API_ORIGIN (an API on another origin), WEB_ERROR_ORIGIN (GlitchTip's origin when error reporting
# is on), PORT.
FROM ${NODE_IMAGE} AS runtime
ARG GIT_SHA=dev
ENV NODE_ENV=production \
    PORT=8080 \
    GIT_SHA=${GIT_SHA}
WORKDIR /app
# Debian security updates on top of the pinned base, as in apps/api/Dockerfile; then no npm/npx (never run here).
RUN apt-get update \
    && apt-get -y --no-install-recommends upgrade \
    && apt-get clean \
    && rm -rf /var/lib/apt/lists/* /var/cache/apt/* /var/log/apt /var/log/dpkg.log \
    && rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx
# Files owned by root and not writable by `node`: the server only reads them.
COPY --from=build /repo/scripts/lib/compress.mjs scripts/lib/compress.mjs
COPY --from=build /repo/scripts/lib/export-csp.mjs scripts/lib/export-csp.mjs
COPY --from=build /repo/scripts/lib/noindex.mjs scripts/lib/noindex.mjs
COPY --from=build /repo/apps/web/scripts/serve-static.mjs apps/web/scripts/serve-static.mjs
COPY --from=build /repo/apps/web/scripts/lib apps/web/scripts/lib
COPY --from=build /repo/apps/web/out apps/web/out
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:8080/login/').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
ENTRYPOINT ["node", "apps/web/scripts/serve-static.mjs", "apps/web/out"]
