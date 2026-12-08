#!/bin/sh
# Publish the built site (docs/) to the gh-pages branch, which GitHub Pages serves
# at https://weon221119-byte.github.io/even-slack-memo/
#
# Usage: npm run deploy   (or: sh scripts/deploy.sh)
set -eu

cd "$(dirname "$0")/.."
root=$(pwd)
remote=$(git remote get-url origin)

npm run build

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cp -R docs/. "$tmp"/

cd "$tmp"
git init -q -b gh-pages
git add -A
git -c user.name="wonjiheon4" -c user.email="weon221119@gmail.com" \
  commit -q -m "Publish built site (gh-pages)"
git push -f "$remote" gh-pages

cd "$root"
echo "Published. Live: https://weon221119-byte.github.io/even-slack-memo/"
