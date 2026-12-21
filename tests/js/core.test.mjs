// The JS API of the npm package on a small made-up export. Needs no private data, so CI runs it.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { api, newCore, readData } from './load.mjs'

const core = newCore()
const [t1, t2] = readData('trainees')
const skill = readData('spark-factors').skills[0]
const saddle = readData('win-saddles')[0]

const dump = [
  {
    viewer_id: 123456789,
    trained_chara_id: 42,
    card_id: t1.id,
    create_time: '2024-06-20 12:34:56',
    // speed 3★, turf 1★, the skill 2★, green 2★
    factor_id_array: [103, 1101, skill.group * 100 + 2, t1.id * 100 + 2],
    win_saddle_id_array: [saddle.id],
    succession_chara_array: [
      { position_id: 10, card_id: t2.id, factor_id_array: [201, 1203], win_saddle_id_array: [saddle.id] },
      { position_id: 11, card_id: t1.id, factor_id_array: [301, 1201] },
    ],
  },
  { card_id: t2.id, factor_id_array: [101], succession_chara_array: [] },
]

test('readUmadump returns UmaGluer import records', () => {
  const { veterans, skipped } = core.readUmadump(dump)
  assert.deepEqual(skipped, [`${t2.name} ${t2.title}: it has no blue or pink spark.`])
  assert.equal(veterans.length, 1)
  const v = veterans[0]
  assert.deepEqual(v, {
    traineeId: t1.id,
    greenStars: 2,
    blue: { type: 'speed', stars: 3 },
    pink: { type: 'turf', stars: 1 },
    white: [{ kind: 'skill', skillId: skill.skillId, stars: 2 }],
    g1Wins: [saddle.race],
    parents: [
      {
        traineeId: t2.id,
        greenStars: 1,
        blue: { type: 'stamina', stars: 1 },
        pink: { type: 'dirt', stars: 3 },
        white: [],
        g1Wins: [saddle.race],
      },
      null,
    ],
    importKey: 'umadump:123456789:42',
    acquiredAt: '2024-06-20T12:34:56.000Z',
  })
})

test('a file that is not an export throws a readable error', () => {
  assert.throws(() => core.readUmadump({ hello: 'world' }), /doesn’t look like an umadump veteran export/)
})

test('filters, affinity and stars on a stored veteran', () => {
  const [imported] = core.readUmadump(dump).veterans
  // UmaGluer's stored veterans carry more fields; they are ignored.
  const v = { ...imported, id: 'x', createdAt: '2024-01-01T00:00:00.000Z', ttTeam: true }

  const bonus = api.g1Bonus(v)
  assert.deepEqual(bonus, { total: 3, parents: [{ shared: [saddle.race], points: 3 }, null] })
  assert.equal(api.sharedG1Points(), 3)
  assert.equal(api.sparkStars(v, { kind: 'blue', scope: 'total', spark: 'speed', stars: 0 }), 3)
  assert.equal(api.sparkStars(v, { kind: 'pink', scope: 'total', spark: 'dirt', stars: 0 }), 3)
  assert.equal(api.sparkStars(v, { kind: 'pink', scope: 'veteran', spark: 'dirt', stars: 0 }), 0)

  const filters = api.parseFilters(
    JSON.stringify([
      { id: 'speed', name: 'Speed 3', conditions: [{ kind: 'blue', spark: 'speed', stars: 3 }] },
      { id: 'off', name: 'Off', active: false, conditions: [{ kind: 'affinity', value: 0 }] },
      { id: 'bad', name: 'Bad', conditions: [{ kind: 'blue', spark: 'nope', stars: 1 }] },
    ]),
  )
  assert.deepEqual(filters, [
    { id: 'speed', name: 'Speed 3', active: true, conditions: [{ kind: 'blue', scope: 'total', spark: 'speed', stars: 3 }] },
    { id: 'off', name: 'Off', active: false, conditions: [{ kind: 'affinity', value: 0, includeTargets: false }] },
  ])
  assert.deepEqual(api.parseFilters('not json'), [])
  assert.deepEqual(api.parseTargets('[1001, 1001, 2.5, "x", 1002]'), [1001, 1002])

  assert.deepEqual(core.hiddenFlags([v, v], filters, []), [true, true])
  assert.equal(core.isHidden(v, [filters[1]], []), false, 'inactive filters do not hide')
  assert.equal(core.passesFilter(filters[1], v, []), true)
  assert.equal(core.conditionValue({ kind: 'affinity', value: 0, includeTargets: false }, v, []), 3)

  const own = core.characterOf(t1.id)
  assert.equal(own, t1.characterId)
  assert.equal(core.characterOf(-1), undefined)
  assert.equal(core.targetAffinity(v, own), undefined, 'no affinity with its own character')
  const other = readData('trainees').find((t) => t.characterId !== own && t.characterId !== t2.characterId)
  const a = core.targetAffinity(v, other.characterId)
  assert.equal(a.targetCharacterId, other.characterId)
  assert.equal(a.total, a.direct + a.viaParents[0] + a.viaParents[1] + a.g1)
  assert.deepEqual(core.bestTargetAffinity(v, [own, other.characterId]), a)
  assert.equal(core.affinityScore(v, [own], true), 3, 'falls back to the G1 bonus')
  assert.equal(core.affinityScore(v, [other.characterId], true), a.total)
  assert.deepEqual(core.listAffinities([v], [own, other.characterId]), [{ best: a, g1: 3 }])
  assert.deepEqual(core.listAffinities([v], []), [{ best: null, g1: 3 }])
})

test('bad input to a typed function throws instead of guessing', () => {
  assert.throws(() => api.g1Bonus({ traineeId: 'x' }), /veteran/)
  assert.throws(() => core.hiddenFlags([], [{ id: 'a' }], []), /filters/)
})

test('game data', () => {
  assert.equal(core.syncedAt, readData('meta').syncedAt)
  assert.throws(() => new api.UmaCore({ trainees: [] }), /affinity is missing|sparkFactors is missing/)
})
