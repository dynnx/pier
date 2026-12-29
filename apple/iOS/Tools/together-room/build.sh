#!/bin/sh
# Makes ../../../Shared/Together/SimpleRoom.js from the computer app's room code. Run it again after
# a change in app/src/lib/together/simple, in app/src-tauri/relay/worker.js or in this folder.
# Needs `pnpm install` in app/ (or PIER_NODE_MODULES pointing at such a node_modules folder).
set -e
cd "$(dirname "$0")"
modules="${PIER_NODE_MODULES:-../../../../app/node_modules}"
esbuild="${ESBUILD:-$(ls -d "$modules"/.pnpm/esbuild@*/node_modules/esbuild/bin/esbuild | tail -1)}"
NODE_PATH="$modules" "$esbuild" entry.ts --bundle --format=iife --target=safari17 --charset=utf8 --legal-comments=none \
  --banner:js="// Made by apple/iOS/Tools/together-room/build.sh. Do not edit by hand." \
  --outfile=../../../Shared/Together/SimpleRoom.js
