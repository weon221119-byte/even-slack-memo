#!/bin/sh
# Publish the built site (docs/) to the root of the gh-pages branch, which GitHub
# Pages serves at https://weon221119-byte.github.io/even-slack-memo/
#
# The same branch also hosts other apps in sub directories — gud/ is the GUD
# Tesla HUD preview at https://weon221119-byte.github.io/even-slack-memo/gud/.
# This script only replaces the root files that belong to Slack Memo and never
# touches a sub directory, so those stay live.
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

# Start from what is live now, so sub directories (gud/) survive the publish.
git clone -q --branch "$branch" --single-branch "$remote" "$tmp/site"

# Replace only the Slack Memo root files (and .git) with the fresh build.
# gud/ is left untouched: it is another app's build, published from a different
# repository, and this script must never overwrite or delete it.
find "$tmp/site" -mindepth 1 -maxdepth 1 ! -name .git ! -name gud -exec rm -rf {} +
(cd docs && tar cf - --exclude=./gud --exclude=gud .) | (cd "$tmp/site" && tar xf -)

if [ ! -f "$tmp/site/gud/index.html" ]; then
  echo "gud/index.html is missing from the publish tree — aborting." >&2
  exit 1
fi

cd "$tmp/site"
git add -A
git -c user.name="wonjiheon4" -c user.email="weon221119@gmail.com" \
  commit -q -m "Publish Slack Memo build (gh-pages, keep gud/)"
git push "$remote" "$branch"

cd "$root"
echo "Published. Slack Memo: https://weon221119-byte.github.io/even-slack-memo/"
echo "           GUD (untouched): https://weon221119-byte.github.io/even-slack-memo/gud/"
