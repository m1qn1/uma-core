// Parity of the npm package with UmaGluer's old TypeScript: replays every
// local/dump_*/expected/oracle.json (written by tools/oracle/oracle.mjs) through the JS API, the
// way UmaGluer's list calls it. tests/oracle.rs checks the same files against the Rust API;
// this one also covers the conversion between JS objects and Rust. The data is private and
// git-ignored, so the test skips without it.
import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { test } from 'node:test'
import { api, newCore } from './load.mjs'

const root = new URL('../../', import.meta.url)
const local = new URL('local/', root)
const files = existsSync(local)
  ? readdirSync(local)
      .filter((d) => d.startsWith('dump_'))
      .map((d) => new URL(`${d}/expected/oracle.json`, local))
      .filter((f) => existsSync(f))
      .sort()
  : []
const read = (rel) => readFileSync(new URL(rel, root), 'utf8')

const whiteKey = (w) => (w.kind === 'skill' ? `skill:${w.skillId}` : w.kind === 'race' ? `race:${w.race}` : `scenario:${w.scenarioId}`)
const parsedUma = (u) => ({
  traineeId: u.traineeId,
  greenStars: u.greenStars,
  blue: u.blue,
  pink: u.pink,
  whiteStars: Object.fromEntries(u.white.map((w) => [whiteKey(w), w.stars])),
  g1Wins: [...u.g1Wins].sort(),
})

test('matches the UmaGluer oracle', { skip: files.length ? false : 'no local/dump_*/expected/oracle.json (private data)' }, async (t) => {
  const core = newCore()
  for (const file of files) {
    await t.test(file.pathname.slice(root.pathname.length), () => {
      const oracle = JSON.parse(readFileSync(file, 'utf8'))
      const { meta } = oracle
      assert.equal(core.syncedAt, meta.gameDataSyncedAt)

      const targets = api.parseTargets(read(meta.targetsPath))
      const filters = api.parseFilters(read(meta.filtersPath))
      assert.deepEqual(targets, meta.targets)
      assert.deepEqual(filters, oracle.filters)
      const all = [...filters, ...oracle.extraFilters]

      const imported = core.readUmadump(JSON.parse(read(meta.dumpPath)))
      assert.deepEqual(imported.skipped, oracle.skipped)
      // As the oracle did: stored records, then UmaGluer's sortByAcquired.
      const time = (v) => Date.parse(v.acquiredAt ?? v.createdAt) || 0
      const veterans = imported.veterans
        .map((v, i) => ({ ...v, id: `v${i}`, createdAt: '1970-01-01T00:00:00.000Z' }))
        .sort((a, b) => time(b) - time(a))
      assert.equal(veterans.length, oracle.veterans.length)

      const hidden = core.hiddenFlags(veterans, filters, targets)
      const hiddenWithExtra = core.hiddenFlags(veterans, all, targets)
      const rows = core.listAffinities(veterans, targets)
      veterans.forEach((v, i) => {
        const e = oracle.veterans[i]
        const at = `#${i + 1} (trained_chara_id ${e.trainedCharaId})`
        assert.equal(Number(v.importKey?.split(':')[2]), e.trainedCharaId, `${at} order`)
        assert.equal(v.acquiredAt, e.acquiredAt, `${at} acquiredAt`)
        assert.deepEqual(
          { ...parsedUma(v), white: v.white.map(whiteKey).sort(), parents: v.parents.map((p) => p && parsedUma(p)) },
          { ...e.parsed, traineeId: e.traineeId },
          `${at} sparks`,
        )
        all.forEach((f, j) => {
          const values = f.conditions.map((c) => core.conditionValue(c, v, targets))
          assert.deepEqual(values, e.filters[j].values, `${at} filter ${f.name} values`)
          assert.equal(core.passesFilter(f, v, targets), e.filters[j].passes, `${at} filter ${f.name}`)
        })
        assert.equal(hidden[i], e.hidden, `${at} hidden`)
        assert.equal(core.isHidden(v, filters, targets), e.hidden, `${at} isHidden`)
        assert.equal(hiddenWithExtra[i], e.hiddenWithExtra, `${at} hidden with extra filters`)
        assert.deepEqual(oracle.sparkConditions.map((c) => api.sparkStars(v, c)), e.sparkStars, `${at} spark stars`)
        assert.equal(api.g1Bonus(v).total, e.g1Bonus, `${at} g1Bonus`)
        assert.deepEqual(rows[i], { best: core.bestTargetAffinity(v, targets) ?? null, g1: e.g1Bonus }, `${at} list row`)
        assert.equal(core.affinityScore(v, [], true), e.affinityNoTargets, `${at} affinity, no targets`)
        const own = core.characterOf(v.traineeId)
        assert.equal(core.affinityScore(v, own === undefined ? [] : [own], true), e.affinityOwnCharacterOnly, `${at} own character`)
        const affinity = oracle.affinityCharacters.map((c) => {
          const a = core.targetAffinity(v, c)
          return a ? [a.direct, a.viaParents[0], a.viaParents[1], a.g1, a.total] : null
        })
        assert.deepEqual(affinity, e.targetAffinity, `${at} target affinity`)
      })
    })
  }
})
