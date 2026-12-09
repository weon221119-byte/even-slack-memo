#!/bin/sh
# Publish the built site (docs/) to the root of the gh-pages branch, which GitHub
# Pages serves at https://weon221119-byte.github.io/even-slack-memo/
#
# Layout of the published branch:
#   /          — Slack Memo (this app, built here)
#   /yt/       — YT Sub (built from work/even-yt-sub, copied into docs/yt)
#   /gud/      — GUD Tesla HUD demo (published from another repository)
#
# The root and yt/ are replaced from docs/. gud/ is never touched: it belongs to
# another app and is only checked for existence before pushing.
#
# Usage: npm run deploy   (or: sh scripts/deploy.sh)
set -eu

cd "$(dirname "$0")/.."
root=$(pwd)
remote=$(git remote get-url origin)
branch=gh-pages

npm run build

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

# Start from what is live now, so gud/ survives the publish.
git clone -q --branch "$branch" --single-branch "$remote" "$tmp/site"

if [ ! -d docs/yt ]; then
  echo "docs/yt is missing — run publish:yt in work/even-yt-sub first." >&2
  exit 1
fi
if [ ! -f docs/yt/index.html ]; then
  echo "docs/yt/index.html is missing — the YT Sub build is incomplete." >&2
  exit 1
fi

# Replace the root files and yt/ with the fresh build; keep .git and gud/.
find "$tmp/site" -mindepth 1 -maxdepth 1 ! -name .git ! -name gud -exec rm -rf {} +
(cd docs && tar cf - --exclude=./gud --exclude=gud .) | (cd "$tmp/site" && tar xf -)

if [ ! -f "$tmp/site/gud/index.html" ]; then
  echo "gud/index.html is missing from the publish tree — aborting." >&2
  exit 1
fi
if [ ! -f "$tmp/site/yt/index.html" ]; then
  echo "yt/index.html is missing from the publish tree — aborting." >&2
  exit 1
fi

cd "$tmp/site"
git add -A
git -c user.name="wonjiheon4" -c user.email="weon221119@gmail.com" \
  commit -q -m "Publish Slack Memo + YT Sub builds (gh-pages, keep gud/)"
git push "$remote" "$branch"

cd "$root"
echo "Published. Slack Memo: https://weon221119-byte.github.io/even-slack-memo/"
echo "           GUD (untouched): https://weon221119-byte.github.io/even-slack-memo/gud/"
echo "           YT Sub: https://weon221119-byte.github.io/even-slack-memo/yt/"
