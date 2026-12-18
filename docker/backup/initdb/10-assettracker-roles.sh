#!/usr/bin/env bash
# docker-entrypoint-initdb.d (first start of an EMPTY data directory only): the five application roles with the
# passwords of the environment (the Cloud database, deploy/coolify/database.yml). Without them (the restore drill, a
# side server) nothing is done. Later password changes: `docker exec <database> at-roles` (deploy-coolify.md).
set -euo pipefail
if [ -n "${APP_OWNER_PASSWORD:-}" ]; then
  at-roles
else
  echo "assettracker: APP_*_PASSWORD not set; application roles not created (run at-roles when needed)"
fi
