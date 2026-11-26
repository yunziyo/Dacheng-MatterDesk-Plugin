#!/bin/sh
# Double-click to copy existing folder materials into real case directories.
# Exit the Harness first: it holds the workbench state in memory.
set -eu
HERE="$(cd "$(dirname "$0")" && pwd)"
cd "$HERE"
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
node scripts/backfill-cli.mjs "$@"
if [ -f .run/folder-backfill-report.md ]; then open .run/folder-backfill-report.md || true; fi
printf '\n完成。按回车关闭这个窗口。'
read _
