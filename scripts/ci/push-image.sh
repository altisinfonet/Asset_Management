#!/usr/bin/env bash
# Pushes images to the registry the job is signed in to, and proves each one arrived (CI "Publish ... image" jobs).
#
#   scripts/ci/push-image.sh ghcr.io/<owner>/<repo>/web:<sha> ghcr.io/<owner>/<repo>/web:main
#
# For each reference: `docker push`, retried with a growing wait when the registry fails in a way that can pass (a 5xx,
# a rate limit, a dropped connection, a blob the registry lost during the upload); then the registry is asked for the
# tag and must answer with the digest the push printed. A failure ends with one `::error::` line that names the likely
# cause, so the job page says why without opening the log. Settings: PUSH_ATTEMPTS (default 4), PUSH_BACKOFF (first
# wait in seconds, doubled each time; default 15).
set -uo pipefail
[ $# -gt 0 ] || { echo "usage: push-image.sh <image reference>..." >&2; exit 2; }
attempts="${PUSH_ATTEMPTS:-4}"
backoff="${PUSH_BACKOFF:-15}"
log="$(mktemp)"
trap 'rm -f "$log"' EXIT

# What a failed push most likely means, from docker's own words. Prints "<kind> <explanation>"; kind is `retry` (worth
# another attempt) or `stop` (another attempt fails the same way).
cause() {
  local out="$1"
  case "$out" in
    *"does not exist locally"* | *"tag does not exist"* | *"No such image"* | *"invalid reference format"*)
      echo "stop the image is not on this machine under that name: the build named it differently (compare the compose file's image: with the reference)" ;;
    *"no space left on device"*)
      echo "stop the runner's disk is full" ;;
    *toomanyrequests* | *"429 Too Many Requests"* | *"rate limit"*)
      echo "retry the registry is rate-limiting this runner (429 Too Many Requests)" ;;
    *"500 Internal"* | *"502 Bad Gateway"* | *"503 Service"* | *"504 Gateway"* | *"received unexpected HTTP status: 5"* | *"status: 5"* | *unavailable* | *UNAVAILABLE*)
      echo "retry the registry answered with a server error (5xx): a problem on its side" ;;
    *"blob upload unknown"* | *"BLOB_UPLOAD_UNKNOWN"* | *"blob unknown"* | *"BLOB_UNKNOWN"* | *"manifest blob unknown"*)
      echo "retry the registry lost a layer during the upload (blob unknown), seen on the first push into a new package and with cross-repository mounts" ;;
    *"unexpected EOF"* | *"connection reset"* | *"broken pipe"* | *"i/o timeout"* | *"TLS handshake timeout"* | *"context deadline exceeded"* | *"no such host"* | *"connection refused"*)
      echo "retry the connection to the registry broke during the push" ;;
    *denied* | *unauthorized* | *UNAUTHORIZED* | *"403 Forbidden"* | *write_package* | *"insufficient_scope"*)
      echo "retry the registry refused the write: the job needs 'packages: write', and a package that already exists must give this repository write access (GitHub: the package's settings, 'Manage Actions access'); right after a new package is made this can also pass on its own" ;;
    *"manifest invalid"* | *MANIFEST_INVALID* | *"unsupported"*)
      echo "stop the registry refused the image's manifest (manifest invalid / unsupported media type)" ;;
    *)
      echo "retry no known cause in docker's output (see the lines above)" ;;
  esac
}

# The digest the registry holds for a reference, or nothing.
remote_digest() {
  docker buildx imagetools inspect --format '{{json .Manifest}}' "$1" 2>/dev/null |
    sed -n 's/^  "digest": "\(sha256:[0-9a-f]\{64\}\)",\{0,1\}$/\1/p' | head -n 1
}

push_one() {
  local ref="$1" try=1 wait="$backoff" pushed verdict kind why found said
  while :; do
    echo "--- docker push $ref (attempt $try of $attempts)"
    if docker push "$ref" 2>&1 | tee "$log"; then
      pushed="$(sed -n 's/.*digest: \(sha256:[0-9a-f]\{64\}\) size: [0-9]*.*/\1/p' "$log" | tail -n 1)"
      # The registry must answer for the tag with the digest the push printed (a few tries: some registries take a
      # moment before a new tag answers everywhere).
      for check in 1 2 3; do
        found="$(remote_digest "$ref")"
        if [ -n "$pushed" ] && [ "$found" = "$pushed" ]; then
          echo "verified: $ref = $found"
          return 0
        fi
        [ "$check" = 3 ] || sleep 5
      done
      verdict="retry the push said it finished, but the registry answers ${found:-nothing} for the tag (expected ${pushed:-a digest in the push output})"
    else
      verdict="$(cause "$(cat "$log")")"
      # docker's own last words, without the per-layer progress lines
      said="$(grep -vE ': (Preparing|Waiting|Pushing|Pushed|Layer already exists|Already exists|Mounted from .*)$|^The push refers to' "$log" |
        tail -n 1 | tr -d '\r%')"
      [ -z "$said" ] || verdict="$verdict (docker: $said)"
    fi
    kind="${verdict%% *}"
    why="${verdict#* }"
    if [ "$kind" = stop ] || [ "$try" -ge "$attempts" ]; then
      echo "::error title=Image push failed::$ref after $try attempt(s): $why"
      return 1
    fi
    echo "::warning title=Image push retried::$ref attempt $try: $why; trying again in ${wait}s"
    sleep "$wait"
    try=$((try + 1))
    wait=$((wait * 2))
  done
}

for ref in "$@"; do
  push_one "$ref" || exit 1
  if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then
    echo "Pushed and verified \`$ref\` ($(remote_digest "$ref"))" >>"$GITHUB_STEP_SUMMARY"
  fi
done
