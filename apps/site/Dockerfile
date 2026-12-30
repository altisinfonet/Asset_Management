# syntax=docker/dockerfile:1.7
# The public website (apps/site, `<domain>`): the static export behind scripts/serve-static.mjs, which sends the security
# headers and each page's Content Security Policy (ED-92). What the Cloud runs on Coolify (deploy/coolify, ED-97).
# Build from the monorepo root:  docker build -f apps/site/Dockerfile --target runtime .
# The site's settings are read at BUILD time (site.config.ts): pass them as build arguments (NEXT_PUBLIC_SITE_*).
ARG NODE_IMAGE=node:24-slim@sha256:873f586f3794f52281bd039bf02c048a0be08fde619338f9941bad1eb6b34530

FROM ${NODE_IMAGE} AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH npm_config_store_dir=/pnpm/store CI=true NEXT_TELEMETRY_DISABLED=1
RUN corepack enable
WORKDIR /repo

FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY apps/site/package.json apps/site/
COPY packages/schemas/package.json packages/schemas/
COPY packages/api-client/package.json packages/api-client/
COPY packages/ui-tokens/package.json packages/ui-tokens/
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile --filter "@assettracker/site..."

FROM deps AS build
ARG NEXT_PUBLIC_SITE_PRODUCT_NAME=
ARG NEXT_PUBLIC_SITE_DOMAIN=
ARG NEXT_PUBLIC_SITE_APP_URL=
ARG NEXT_PUBLIC_SITE_API_URL=
ARG NEXT_PUBLIC_SITE_DOCS_URL=
ARG NEXT_PUBLIC_SITE_SUPPORT_EMAIL=
ARG NEXT_PUBLIC_SITE_COMPANY_NAME=
ARG NEXT_PUBLIC_SITE_COMPANY_CIN=
ARG NEXT_PUBLIC_SITE_CONTACT_ADDRESS=
COPY tsconfig.base.json ./
COPY docs/design/tokens.json docs/design/tokens.json
# the help pages are the user guides (and their screenshots)
COPY docs/guides docs/guides
COPY scripts scripts
COPY packages packages
# the plan table and the account-deletion texts are shared with the api and the web app (plain TypeScript, no imports)
COPY apps/api/src/control-plane/plans.ts apps/api/src/control-plane/plans.ts
COPY apps/web/src/i18n/messages/account-deletion.ts apps/web/src/i18n/messages/account-deletion.ts
COPY apps/site apps/site
RUN pnpm --filter "@assettracker/site..." run build

# ---------------------------------------------------------------- runtime
# The export and the static server only (Node's own modules, no node_modules). Runs as `node` (uid 1000) on port 8080,
# read-only root filesystem in deploy/coolify/docker-compose.yml; nothing is written at run time.
# BRANDING_API_URL (run time, optional): the API's address, for the operator's logo and tab icon (ED-103).
FROM ${NODE_IMAGE} AS runtime
ARG GIT_SHA=dev
ENV NODE_ENV=production GIT_SHA=${GIT_SHA}
WORKDIR /app
RUN apt-get update \
    && apt-get -y --no-install-recommends upgrade \
    && apt-get clean \
    && rm -rf /var/lib/apt/lists/* /var/cache/apt/* /var/log/apt /var/log/dpkg.log \
    && rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx
COPY --from=build /repo/scripts/lib/compress.mjs scripts/lib/compress.mjs
COPY --from=build /repo/scripts/lib/export-csp.mjs scripts/lib/export-csp.mjs
COPY --from=build /repo/scripts/lib/noindex.mjs scripts/lib/noindex.mjs
COPY --from=build /repo/scripts/lib/service-branding.mjs scripts/lib/service-branding.mjs
COPY --from=build /repo/apps/site/scripts/serve-static.mjs apps/site/scripts/serve-static.mjs
COPY --from=build /repo/apps/site/scripts/lib apps/site/scripts/lib
COPY --from=build /repo/apps/site/out apps/site/out
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:8080/').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
ENTRYPOINT ["node", "apps/site/scripts/serve-static.mjs", "apps/site/out", "--port=8080"]
