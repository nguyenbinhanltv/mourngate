#!/usr/bin/env bash
# Try an image of the small server the way the cluster runs it: read-only, uid 101, no capabilities, 128 MB.
#   bash scripts/check-server.sh <image> [port, 8081 without one]
# A message and a count go in, strangers are turned away, the owner's command shows both, and they outlive the container.
set -euo pipefail
image="${1:?usage: check-server.sh <image> [port]}"; port="${2:-8081}"
name="mourngate-check-$$"; base="http://localhost:$port"
trap 'docker rm -f "$name" >/dev/null 2>&1 || true; docker volume rm "$name" >/dev/null 2>&1 || true' EXIT
stop() { echo "FAIL $image: $*"; docker logs "$name" 2>&1 | tail -5; exit 1; }

start() {
  docker run -d --name "$name" --read-only --user 101:101 --cap-drop ALL --security-opt no-new-privileges --memory 128m --memory-swap 128m -v "$name:/data" -p "$port:8080" "$image" >/dev/null
  for _ in $(seq 40); do curl -sf -m 2 -o /dev/null "$base/api/healthz" && return; sleep 0.25; done
  stop "it does not say that it is well"
}
# want <status> <what it is> [curl options…]
want() {
  local status="$1" what="$2" got; shift 2
  got="$(curl -s -m 20 -o /dev/null -w '%{http_code}' "$@")" || true
  [ "$got" = "$status" ] || stop "$what: $got, not $status"
}
page=(-H "Origin: $base" -H 'Content-Type: application/json')
word='{"about":"good","words":"A word of the check, nothing more.","facts":null}'
count='{"build":"0000000","steps":[["opened",""],["zone","choir"]]}'

start
want 204 'a message' "${page[@]}" -d "$word" "$base/api/word"
want 204 'a count' "${page[@]}" -d "$count" "$base/api/count"
want 403 'a message from another page' -H 'Origin: https://example.org' -H 'Content-Type: application/json' -d "$word" "$base/api/word"
want 400 'a message with a field too much' "${page[@]}" -d "${word%\}},\"name\":1}" "$base/api/word"
want 413 'a message of a megabyte' "${page[@]}" --data-binary @<(head -c 1000000 /dev/zero) "$base/api/word"
want 405 'reading' "$base/api/word"
want 404 'anything else' "$base/api/words"
# A new container on the same volume, as after every release.
docker stop -t 20 "$name" >/dev/null
[ "$(docker inspect -f '{{.State.ExitCode}}' "$name")" = 0 ] || stop "it does not end by itself"
docker rm "$name" >/dev/null
start
said="$(docker exec "$name" node server/read.ts words --since 2d)" || stop "the messages cannot be read"
grep -q 'A word of the check' <<<"$said" || stop "the message is gone"
said="$(docker exec "$name" node server/read.ts counts)" || stop "the counts cannot be read"
grep -Eq '^zone: choir +1$' <<<"$said" || stop "the count is gone"
[ "$(docker inspect -f '{{.State.OOMKilled}}' "$name")" = false ] || stop "128 MB are not enough"
echo "ok   $image"
