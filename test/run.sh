#!/bin/sh
# Run the glasses auto-off test in Node with the SDK swapped for a fake.
#
#   sh test/run.sh
#
# tsconfig has "types": [] and no DOM lib, so the bundle starts with a tiny
# window stub (the banner in run.sh) before the real modules are evaluated.
set -eu

cd "$(dirname "$0")/.."
npx esbuild test/auto-off.test.ts \
  --bundle \
  --format=esm \
  --platform=node \
  --banner:js="globalThis.window = globalThis;" \
  --alias:@evenrealities/even_hub_sdk=./test/fake-sdk.ts \
  --outfile=.test-build/auto-off.mjs \
  --log-level=warning

node .test-build/auto-off.mjs
