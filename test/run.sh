#!/bin/sh
# Run the Node tests with the SDK swapped for a fake (no device needed).
#
#   sh test/run.sh
#
# tsconfig has "types": [] and no DOM lib, so the bundle starts with a tiny
# window stub (the banner in run.sh) before the real modules are evaluated.
set -eu

cd "$(dirname "$0")/.."

bundle() {
  npx esbuild "$1" \
    --bundle \
    --format=esm \
    --platform=node \
    --banner:js="globalThis.window = globalThis;" \
    --alias:@evenrealities/even_hub_sdk=./test/fake-sdk.ts \
    --outfile="$2" \
    --log-level=warning
}

bundle test/auto-off.test.ts .test-build/auto-off.mjs
bundle test/autoflow.test.ts .test-build/autoflow.mjs
bundle test/audio.test.ts .test-build/audio.mjs

node .test-build/auto-off.mjs
echo
node .test-build/autoflow.mjs
echo
node .test-build/audio.mjs
