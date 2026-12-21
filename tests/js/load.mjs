// Loads the built npm package (scripts/build-npm.sh → npm/dist/) the way Node users do.
import { readFileSync } from 'node:fs'

const dist = new URL('../../npm/dist/', import.meta.url)
const core = await import(new URL('wasm/uma_core.js', dist).href)
core.initSync({ module: readFileSync(new URL('wasm/uma_core_bg.wasm', dist)) })

export const readData = (name) => JSON.parse(readFileSync(new URL(`data/${name}.json`, dist), 'utf8'))

export function newCore() {
  return new core.UmaCore({
    trainees: readData('trainees'),
    affinity: readData('affinity'),
    sparkFactors: readData('spark-factors'),
    winSaddles: readData('win-saddles'),
    meta: readData('meta'),
  })
}

export const api = core
