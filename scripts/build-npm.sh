#!/usr/bin/env bash
# Builds the npm package @m1qn1/uma-core into npm/dist/: the WebAssembly build of
# crates/uma_core_wasm, the game data in data/gametora/ and its types (scripts/types.ts).
# The package version is the workspace version in Cargo.toml.
#
#   scripts/build-npm.sh            then: (cd npm/dist && npm publish)
#
# Needs wasm-pack and the wasm32-unknown-unknown target.
set -euo pipefail
cd "$(dirname "$0")/.."

version=$(sed -n '/^\[workspace.package\]/,/^\[/{s/^version = "\(.*\)"/\1/p}' Cargo.toml)
[ -n "$version" ] || { echo "no workspace version in Cargo.toml" >&2; exit 1; }

wasm-pack build crates/uma_core_wasm --release --target web \
  --out-dir ../../target/wasm-pkg --out-name uma_core --no-pack

rm -rf npm/dist
mkdir -p npm/dist/wasm npm/dist/data
cp target/wasm-pkg/uma_core.js target/wasm-pkg/uma_core.d.ts \
  target/wasm-pkg/uma_core_bg.wasm target/wasm-pkg/uma_core_bg.wasm.d.ts npm/dist/wasm/
cp data/gametora/*.json npm/dist/data/
cp scripts/types.ts npm/dist/data/types.d.ts
cp npm/README.md LICENSE npm/dist/
node -e '
  const fs = require("fs")
  const pkg = JSON.parse(fs.readFileSync("npm/package.json", "utf8"))
  pkg.version = process.argv[1]
  fs.writeFileSync("npm/dist/package.json", JSON.stringify(pkg, null, 2) + "\n")
' "$version"
echo "npm/dist: @m1qn1/uma-core@$version ($(du -sh npm/dist | cut -f1))"
