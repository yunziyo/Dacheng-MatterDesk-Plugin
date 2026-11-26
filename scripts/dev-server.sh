#!/bin/sh
# Runs the isolated Harness used to try the prototype, on the given port
# (default 3990). It uses the runtime and data directory under
# ../harness-verify, so the user's own ~/.dsh is never touched.
#
# Stop it by creating the file .run/stop-<port> in the plugin directory:
#   touch .run/stop-3990
set -eu

HERE="$(cd "$(dirname "$0")/.." && pwd)"
RUNTIME="$HERE/../harness-verify"
PORT="${1:-3990}"
STOP_FILE="$HERE/.run/stop-$PORT"
URL_FILE="$HERE/.run/url-$PORT"
LOG_FILE="$HERE/.run/server-$PORT.log"
PID_FILE="$HERE/.run/pid-$PORT"

umask 077
mkdir -p "$HERE/.run"
rm -f "$STOP_FILE" "$URL_FILE"
printf '%s\n' "$$" > "$PID_FILE"
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
# Documents may contain iCloud placeholders. Keep the dependency tree available
# offline, and use the lockfile hash to select the matching runtime.
LOCK=$(shasum -a 256 "$RUNTIME/package-lock.json" | cut -d ' ' -f 1)
CACHE_PARENT="$HOME/Library/Caches/case-workbench"
CACHE="$CACHE_PARENT/$LOCK"
if [ ! -x "$CACHE/node_modules/.bin/dsh" ]; then
  mkdir -p "$CACHE_PARENT"
  BUILD=$(mktemp -d "$CACHE_PARENT/build.XXXXXX")
  cp "$RUNTIME/package.json" "$RUNTIME/package-lock.json" "$BUILD/"
  (cd "$BUILD" && npm ci --offline --no-audit --no-fund)
  mv "$BUILD" "$CACHE"
fi
export PATH="$CACHE/node_modules/.bin:$PATH"
export DSH_HOME="$RUNTIME/dsh-home"

dsh web --no-open --port "$PORT" > "$LOG_FILE" 2>&1 < /dev/null &
SERVER_PID=$!
trap 'kill "$SERVER_PID" 2>/dev/null || true; rm -f "$PID_FILE"' EXIT INT TERM

while kill -0 "$SERVER_PID" 2>/dev/null; do
  if [ ! -f "$URL_FILE" ]; then
    URL="$(sed -n 's/^dsh web: \(https\{0,1\}:\/\/[^ ]*\).*$/\1/p' "$LOG_FILE" | head -n 1)"
    if [ -n "$URL" ]; then
      printf '%s\n' "$URL" > "$URL_FILE"
      printf '本机服务就绪。\n'
    fi
  fi
  if [ -f "$STOP_FILE" ]; then
    rm -f "$STOP_FILE"
    break
  fi
  sleep 1
done
if [ ! -f "$URL_FILE" ]; then
  cat "$LOG_FILE" >&2
  exit 1
fi
