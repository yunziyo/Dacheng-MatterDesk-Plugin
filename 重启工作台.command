#!/bin/sh
# One double-click dev loop: rebuild the UI, migrate folder bindings, then
# restart Harness and reopen the workbench.
set -eu
HERE="$(cd "$(dirname "$0")" && pwd)"
cd "$HERE"
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"

echo "① 重新构建前端…"
npm run build

echo "② 退出 DeepSeek Harness…"
osascript -e 'tell application "DeepSeek Harness" to quit' 2>/dev/null || true
for i in $(seq 1 20); do
  if ! pgrep -f "DeepSeek Harness.app" >/dev/null 2>&1; then break; fi
  sleep 1
done

echo "③ 补绑本地文件夹（汤净 / 邱霜飞 / 魏宇锋诉陈绍强民间借贷）…"
node scripts/adopt-folders-cli.mjs --root "/Users/mo/AAA麦当劳/A杨" || true

echo "④ 重新启动…"
open -a "DeepSeek Harness"
sleep 8
echo "完成。启动后会自动打开案件工作台。"
