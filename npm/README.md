# @m1qn1/uma-core

The veteran logic of [UmaGluer](https://github.com/m1qn1/UmaGluer) (umadump import, filters,
affinity), compiled from the Rust crate `uma_core` that [UmaOverGlued](https://github.com/m1qn1/UmaOverGlued)
uses too, plus the global-server game data it reads (from [GameTora](https://gametora.com/umamusume)).
Source: https://github.com/m1qn1/uma-core

```ts
import init, { UmaCore, parseFilters } from '@m1qn1/uma-core'
import type { Trainee } from '@m1qn1/uma-core/types'
import traineesUrl from '@m1qn1/uma-core/data/trainees.json?url' // Vite

await init() // fetches the .wasm next to the module
const core = new UmaCore({ trainees, affinity, sparkFactors, winSaddles, meta })
const { veterans, skipped } = core.readUmadump(JSON.parse(text))
const hidden = core.hiddenFlags(veterans, parseFilters(localStorage.getItem('umagluer.filters') ?? '[]'), targets)
```

Data files: `data/{trainees,skills,g1-races,affinity,spark-factors,win-saddles,meta}.json`;
their types are in `@m1qn1/uma-core/types`.

With Vite, exclude the package from dependency pre-bundling so the `.wasm` URL resolves:
`optimizeDeps: { exclude: ['@m1qn1/uma-core'] }`. In Node, call `initSync({ module: bytes })`
with the bytes of `wasm/uma_core_bg.wasm`.
