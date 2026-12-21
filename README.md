# uma-core

The veteran logic shared by [UmaGluer](https://github.com/m1qn1/UmaGluer) (web app) and
[UmaOverGlued](https://github.com/m1qn1/UmaOverGlued) (desktop overlay), written once in Rust:

- **umadump import**: veterans and their parents from Werseter's `trained_chara_data.json` or
  rockisch's `data.json`
- **filters**: UmaGluer's saved "keep" filters (spark stars, affinity), their normalisation and
  their JSON (`Filter::to_value`, `filters_to_value`: the format both apps import and export)
- **catalog**: what a filter editor picks from (white skills, G1 races, scenarios, characters) and
  UmaGluer's filter descriptions, for UmaOverGlued's native editor
- **affinity**: GameTora's global-server compatibility (relations, shared G1 wins)
- **game data**: `data/gametora/`, synced daily from [GameTora](https://gametora.com/umamusume)

Changing a rule here changes it in both apps once they pick up the new version.

| Path | What |
|------|------|
| `crates/uma_core` | The logic. Default feature `bundled` embeds `data/gametora/` (`GameData::bundled()`) and adds file loaders (`inputs`). |
| `crates/uma_core_wasm` | WebAssembly bindings for UmaGluer. `src/shapes.rs` defines UmaGluer's JSON shapes; their TypeScript types are generated from it. |
| `data/gametora/` | Game data. Don't edit by hand: `npm run sync:data` (and the daily `sync-data` workflow) rewrites it. |
| `scripts/sync-gametora.ts`, `scripts/types.ts` | The sync and the shapes of the data files. When the game adds a G1 saddle or a racetrack, add it to `G1_SADDLES` / `TRACK_NAMES` there. |
| `scripts/build-npm.sh`, `npm/` | Builds the npm package `@m1qn1/uma-core` into `npm/dist/`. |
| `tools/oracle/`, `tests/` | Parity with UmaGluer's original TypeScript, on private dumps in `local/` (git-ignored). |

## How the apps use it

**UmaOverGlued** (Rust) depends on a tag through git:

```toml
uma_core = { git = "https://github.com/m1qn1/uma-core", tag = "v0.1.1" }
```

**UmaGluer** (TypeScript) depends on the npm package, which contains the WebAssembly build,
the data files (`@m1qn1/uma-core/data/*.json`) and their types (`@m1qn1/uma-core/types`):

```ts
import init, { UmaCore, parseFilters } from '@m1qn1/uma-core'
await init()
const core = new UmaCore({ trainees, affinity, sparkFactors, winSaddles, meta })
core.readUmadump(json)                       // { veterans, skipped }
core.hiddenFlags(veterans, filters, targets) // kept by a filter?
core.listAffinities(veterans, targets)       // best target score + G1 bonus per veteran
```

### Working on both at once

Without publishing anything:

- UmaOverGlued: add to its `.cargo/config.toml` (git-ignored there)
  ```toml
  [patch."https://github.com/m1qn1/uma-core"]
  uma_core = { path = "../uma-core/crates/uma_core" }
  ```
  Remove it and run `cargo update -p uma_core` before committing UmaOverGlued's `Cargo.lock`
  (with the patch active, the lock records the local path).
- UmaGluer: `scripts/build-npm.sh` here, then in UmaGluer `npm install --no-save --install-links ../uma-core/npm/dist`
  (run `npm ci` afterwards to go back to the published version).

## Release

1. On `main`, bump `version` in `Cargo.toml` (`[workspace.package]`) and commit.
2. *Actions → Deploy → Run workflow* (from `main`). It merges `main` into the `release` branch
   and starts the Release workflow there, which tests, publishes `@m1qn1/uma-core` to npm and
   tags the commit `vX.Y.Z`. Deploy refuses a version that is already tagged.
3. UmaGluer: `npm install @m1qn1/uma-core@X.Y.Z`. UmaOverGlued: set `tag = "vX.Y.Z"`, then
   `cargo update -p uma_core`.

The very first version has to be published by hand, because npm only lets you set up trusted
publishing for a package that exists: `npm login`, `scripts/build-npm.sh`,
`cd npm/dist && npm publish --access public`. Then on npmjs.com, *@m1qn1/uma-core → Settings →
Trusted publishing*: GitHub Actions, repository `m1qn1/uma-core`, workflow `release.yml`.
Then run Deploy: the Release workflow sees the version is already on npm and only adds the
`v0.1.0` tag.

## Game data

`.github/workflows/sync-data.yml` runs daily and opens (or updates) one PR (`bot/gametora-sync`)
when GameTora's global data changed. The sync fails instead of opening a PR if a dataset looks
broken or shrinks by more than 10% (`ALLOW_SHRINK=1` accepts an expected drop). A new racetrack
shows up as `Track <id>` with a warning.

One-time repo setup: *Settings → Actions → General → Workflow permissions*: allow GitHub
Actions to create and approve pull requests. PRs opened with the default token don't run CI;
for that, add a fine-grained PAT as the `DATA_SYNC_TOKEN` secret (this repo only, Contents +
Pull requests: read & write).

## Tests

```sh
cargo test --workspace                      # Rust, incl. tests/oracle.rs
scripts/build-npm.sh && npm run test:js     # the npm package from JS, incl. the oracle replay
```

The oracle tests replay `local/dump_*/expected/oracle.json`, written by `tools/oracle/oracle.mjs`
from UmaGluer's original TypeScript (see the header of that file for how to make new ones).
Without `local/` they skip.

Game data © GameTora / Cygames; code MIT.
