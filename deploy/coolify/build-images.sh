#!/usr/bin/env bash
# Builds the images of the compose files with OUR public addresses (deploy/coolify/.env.example: app.axemtra.com, ...), for
# a server that pulls instead of building (ED-104). The build arguments stay in one place, the compose files. Run by CI
# (.github/workflows/ci.yml, "Publish ... image"); the api image is built and tested once by CI's own `image` job.
#
#   IMAGE_NAMESPACE=ghcr.io/altisinfonet/asset_management IMAGE_TAG=<commit> deploy/coolify/build-images.sh web site
#   services: web, site, docs, postgres (the database with pgBackRest), migrate (= the api image)
set -euo pipefail
cd "$(dirname "$0")/../.."
: "${IMAGE_NAMESPACE:?}" "${IMAGE_TAG:?}"
[ $# -gt 0 ] || { echo "usage: build-images.sh <service>..." >&2; exit 2; }
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

build() { # compose file, env example, services...
  local file="$1" example="$2" name
  shift 2
  cp "$example" "$work/env"
  # compose refuses a file whose required settings are empty, even for a build that never reads them (passwords, keys)
  for name in $(grep -v '^ *#' "$file" | grep -oE '\$\{[A-Z0-9_]+:\?' | tr -dc 'A-Z0-9_\n' | sort -u); do
    grep -qE "^$name=.+" "$work/env" || echo "$name=not-used-by-the-build" >>"$work/env"
  done
  {
    echo "IMAGE_NAMESPACE=$IMAGE_NAMESPACE"
    echo "IMAGE_TAG=$IMAGE_TAG"
    echo "DB_IMAGE_TAG=$IMAGE_TAG"
    echo "SOURCE_COMMIT=${SOURCE_COMMIT:-$IMAGE_TAG}"
    echo "APP_VERSION=$(sed -n 's/^  "version": "\(.*\)",$/\1/p' apps/api/package.json)"
  } >>"$work/env"
  docker compose --env-file "$work/env" -f "$file" build "$@"
}

app=()
for service in "$@"; do
  if [ "$service" = postgres ]; then
    build deploy/coolify/database.yml deploy/coolify/database.env.example postgres
  else
    app+=("$service")
  fi
done
[ ${#app[@]} = 0 ] || build deploy/coolify/docker-compose.yml deploy/coolify/.env.example "${app[@]}"
