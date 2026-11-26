#!/bin/sh
# Double-click this file on macOS to start the isolated prototype and open it.
set -eu
umask 077

HERE="$(cd "$(dirname "$0")" && pwd)"
PORT=3990
URL_FILE="$HERE/.run/url-$PORT"
PID_FILE="$HERE/.run/pid-$PORT"
LOG_FILE="$HERE/.run/server-$PORT.log"
LAUNCHER_LOG="$HERE/.run/launcher-$PORT.log"
STOP_FILE="$HERE/.run/stop-$PORT"
STARTUP_TIMEOUT=1200
mkdir -p "$HERE/.run"

printf '正在启动案件工作台。首次启动可能需要几分钟，日志：%s\n' "$LAUNCHER_LOG"
if [ -s "$PID_FILE" ] && kill -0 "$(cat "$PID_FILE")" 2>/dev/null; then
  printf '发现已运行的工作台服务，正在连接。\n'
else
  rm -f "$PID_FILE" "$URL_FILE" "$STOP_FILE"
  nohup "$HERE/scripts/dev-server.sh" "$PORT" > "$LAUNCHER_LOG" 2>&1 < /dev/null &
  LAUNCH_PID=$!
fi

COUNT=0
while [ "$COUNT" -lt "$STARTUP_TIMEOUT" ]; do
  if [ -s "$URL_FILE" ]; then
    URL="$(cat "$URL_FILE")"
    printf '案件工作台服务已就绪。\n'
    if [ "${1:-}" = "--print-url" ]; then
      printf '%s#case-workbench\n' "$URL"
    else
      open "$URL#case-workbench-cases"
    fi
    exit 0
  fi
  if [ -n "${LAUNCH_PID:-}" ] && ! kill -0 "$LAUNCH_PID" 2>/dev/null; then
    printf '服务启动失败，请查看 %s\n' "$LOG_FILE" >&2
    exit 1
  fi
  if [ "$COUNT" -gt 0 ] && [ "$((COUNT % 15))" -eq 0 ]; then
    printf '仍在启动（已等待 %s 秒）…\n' "$COUNT"
  fi
  sleep 1
  COUNT=$((COUNT + 1))
done

printf '\n案件工作台没有在 %s 秒内启动。\n' "$STARTUP_TIMEOUT" >&2
if [ -s "$LOG_FILE" ]; then
  printf 'Harness 输出：\n' >&2
  tail -n 60 "$LOG_FILE" >&2
elif [ -s "$LAUNCHER_LOG" ]; then
  printf '启动器输出：\n' >&2
  tail -n 60 "$LAUNCHER_LOG" >&2
else
  printf 'Harness 尚未写出启动日志。\n' >&2
fi
touch "$STOP_FILE"
printf '完整日志位置：%s\n' "$HERE/.run/launcher-$PORT.log" >&2
if [ -s "$LAUNCHER_LOG" ]; then open "$LAUNCHER_LOG"; fi
exit 1
