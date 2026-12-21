// Pulls global-server trainees, skills, G1 races, affinity groups and the ids umadump exports
// use for sparks and G1 wins from GameTora, and writes them to data/gametora/ in our own
// format. UmaOverGlued embeds those files (crates/uma_core) and UmaGluer gets them from the
// npm package.
//
//   node scripts/sync-gametora.ts
//
// Requests: 1 for the manifest, plus 1 per source file whose hash is not in
// .cache/gametora/ yet. When nothing changed upstream it stops after the manifest.
// Generated files are only rewritten when their content changes, so a run with no
// global changes leaves the working tree clean (and the workflow opens no PR).
//
// Env:
//   SYNC_USER_AGENT  User-Agent sent to GameTora (default: uma-core)
//   ALLOW_SHRINK=1   accept a sync where a dataset shrinks by more than 10%

import { existsSync } from 'node:fs'
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type {
  AffinityGroup,
  Aptitudes,
  AptitudeGrade,
  CareerSlot,
  DataMeta,
  G1Race,
  Skill,
  SparkFactors,
  Stats,
  Trainee,
  WinSaddle,
} from './types.ts'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const OUT_DIR = join(ROOT, 'data/gametora')
const CACHE_DIR = join(ROOT, '.cache/gametora')
const STATE_FILE = join(CACHE_DIR, 'state.json')

const BASE = 'https://gametora.com'
const MANIFEST_URL = `${BASE}/data/manifests/umamusume.json`
const SOURCE_KEYS = [
  'character-cards',
  'skills',
  'races',
  'race_instances',
  'factors',
  // Global-server copies (GameTora's compatibility tool reads these for the en server).
  'en/db-files/succession_relation',
  'en/db-files/succession_relation_member',
] as const
type SourceKey = (typeof SOURCE_KEYS)[number]

const USER_AGENT = process.env.SYNC_USER_AGENT || 'uma-core'
const ALLOW_SHRINK = process.env.ALLOW_SHRINK === '1'
const SERVER = 'en'

// GameTora's race data only has track ids. Unknown ids fall back to "Track <id>"
// and print a warning, so add new venues here when they show up.
const TRACK_NAMES: Record<number, string> = {
  10001: 'Sapporo',
  10002: 'Hakodate',
  10003: 'Niigata',
  10004: 'Fukushima',
  10005: 'Nakayama',
  10006: 'Tokyo',
  10007: 'Chukyo',
  10008: 'Kyoto',
  10009: 'Hanshin',
  10010: 'Kokura',
  10101: 'Oi',
  10103: 'Kawasaki',
  10104: 'Funabashi',
  10105: 'Morioka',
  10201: 'Longchamp',
  10202: 'Santa Anita',
}

// Game master data (single_mode_wins_saddle) that GameTora doesn't publish: the saddle ids a
// veteran gets for winning a G1, and the race instance(s) each stands for. Taken from the
// game database. The special saddles (Triple Crown, …) are left out: a veteran with one also
// has the saddle of every race in it. Add new G1 saddles here when they show up in exports.
const G1_SADDLES: Record<number, number[]> = {
  10: [102301], 11: [101901], 12: [101001], 13: [100601], 14: [101201], 15: [101601],
  16: [101501], 17: [100301], 18: [100501], 19: [100901], 20: [100201], 21: [101101],
  22: [101301], 23: [101801], 24: [100401], 25: [100801], 26: [101701], 27: [100701],
  28: [101401], 29: [102001], 30: [100101], 31: [110501], 32: [110601], 33: [102201],
  34: [102401], 35: [102101], 36: [110101], 37: [110401], 38: [110201], 39: [110301],
  147: [102501], 148: [102601], 153: [102701], 155: [102801], 156: [111101], 157: [111201],
  158: [111301], 159: [111401], 160: [111501], 161: [111601], 162: [111701], 163: [111801],
  164: [111901], 165: [110701], 166: [110801], 167: [110901], 168: [111001], 184: [102901],
  185: [931203], 186: [931204], 189: [103001], 190: [103101], 191: [103201],
}

const warnings: string[] = []
const warn = (msg: string) => {
  warnings.push(msg)
  console.warn(`::warning::${msg}`)
}

// ---------------------------------------------------------------- fetching

async function fetchJson(url: string): Promise<unknown> {
  let lastError: unknown
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch(url, {
        headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
        signal: AbortSignal.timeout(30_000),
      })
      if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`)
      // A missing file returns GameTora's HTML 404 page, so check the type.
      const type = res.headers.get('content-type') ?? ''
      if (!type.includes('json')) throw new Error(`Expected JSON from ${url}, got ${type}`)
      return await res.json()
    } catch (err) {
      lastError = err
      if (attempt < 3) await new Promise((r) => setTimeout(r, attempt * 5_000))
    }
  }
  throw lastError
}

async function loadSource(key: SourceKey, hash: string): Promise<unknown> {
  // Some keys are paths; keep the cache flat.
  const cacheKey = key.replaceAll('/', '__')
  const file = join(CACHE_DIR, `${cacheKey}.${hash}.json`)
  if (existsSync(file)) return JSON.parse(await readFile(file, 'utf8'))

  console.log(`Fetching ${key} (${hash})`)
  const data = await fetchJson(`${BASE}/data/umamusume/${key}.${hash}.json`)
  // Drop older copies of this file, then cache the new one.
  for (const name of await readdir(CACHE_DIR)) {
    if (name.startsWith(`${cacheKey}.`) && name !== `${cacheKey}.${hash}.json`) await rm(join(CACHE_DIR, name))
  }
  await writeFile(file, JSON.stringify(data))
  return data
}

// ---------------------------------------------------------------- source shapes (only what we read)

interface RawCard {
  card_id: number
  char_id: number
  name_en: string
  title_en_gl?: string
  rarity: number
  release_en?: string
  aptitude: string[]
  base_stats: number[]
  five_star_stats: number[]
  stat_bonus: number[]
  skills_unique?: number[]
  skills_innate?: number[]
  skills_awakening?: number[]
  skills_awakening_en?: number[]
  skills_event?: number[]
}

interface RawSkill {
  id: number
  name_en?: string
  desc_en?: string
  rarity: number
  cost?: number
  iconid: number
  type?: string[]
  unreleased?: string[]
  loc?: Record<string, { type?: string[] }>
  gene_version?: {
    id: number
    name_en?: string
    desc_en?: string
    rarity: number
    cost?: number
  }
}

interface RawRace {
  id: number
  race_id: number
  name_en: string
  grade: number
  track: number
  course_id: number
  distance: number
  terrain: number
  direction: number
  unreleased_servers?: string[]
}

interface RawRaceInstance {
  instance: number
  year: number
  month: number
  half: number
}

interface RawFactor {
  id: string
  /** Set once the factor is on the global server. */
  name_en_gl?: string
  race_id?: string
  /** Type 41 gives a skill hint; value_1 holds the skill id per star count. */
  effects?: { type: number; value_1: number[] }[]
}

interface RawFactors {
  skill: RawFactor[]
  race: RawFactor[]
  scenario: RawFactor[]
}

interface RawRelation {
  relation_type: number
  relation_point: number
}

interface RawRelationMember {
  relation_type: number
  chara_id: number
}

// ---------------------------------------------------------------- transforms

const GRADES = new Set(['S', 'A', 'B', 'C', 'D', 'E', 'F', 'G'])

function grade(value: string | undefined, where: string): AptitudeGrade {
  if (value && GRADES.has(value)) return value as AptitudeGrade
  throw new Error(`Bad aptitude "${value}" in ${where}`)
}

function stats(v: number[], where: string): Stats {
  if (v?.length !== 5 || v.some((n) => typeof n !== 'number')) throw new Error(`Bad stat block in ${where}`)
  const [speed, stamina, power, guts, wit] = v
  return { speed, stamina, power, guts, wit }
}

function aptitudes(a: string[], where: string): Aptitudes {
  if (a?.length !== 10) throw new Error(`Bad aptitude list in ${where}`)
  // GameTora order: turf, dirt, short, mile, medium, long, front, pace, late, end
  const g = (i: number) => grade(a[i], where)
  return {
    surface: { turf: g(0), dirt: g(1) },
    distance: { short: g(2), mile: g(3), medium: g(4), long: g(5) },
    strategy: { front: g(6), pace: g(7), late: g(8), end: g(9) },
  }
}

const onGlobal = (unreleased: string[] | undefined) => !unreleased?.includes(SERVER)

function buildSkills(raw: RawSkill[]): Skill[] {
  return raw
    .filter((s) => onGlobal(s.unreleased))
    .map((s): Skill => {
      if (!s.name_en || !s.desc_en) throw new Error(`Global skill ${s.id} has no English name/description`)
      const gene = s.gene_version
      return {
        id: s.id,
        name: s.name_en,
        description: s.desc_en,
        rarity: s.rarity,
        cost: s.cost ?? null,
        iconId: s.iconid,
        tags: s.loc?.[SERVER]?.type ?? s.type ?? [],
        inherited: gene
          ? {
              id: gene.id,
              name: gene.name_en ?? s.name_en,
              description: gene.desc_en ?? '',
              rarity: gene.rarity,
              cost: gene.cost ?? null,
            }
          : null,
      }
    })
    .sort((a, b) => a.id - b.id)
}

function buildTrainees(raw: RawCard[], skillIds: Set<number>): Trainee[] {
  const keepKnown = (ids: number[] | undefined, card: RawCard) => {
    const all = ids ?? []
    const known = all.filter((id) => skillIds.has(id))
    if (known.length !== all.length) {
      const missing = all.filter((id) => !skillIds.has(id))
      warn(`Trainee ${card.card_id} references skills not on global: ${missing.join(', ')} (dropped)`)
    }
    return known
  }

  return raw
    .filter((c) => c.release_en)
    .map((c): Trainee => {
      const where = `trainee ${c.card_id}`
      return {
        id: c.card_id,
        characterId: c.char_id,
        name: c.name_en,
        title: c.title_en_gl ?? '',
        rarity: c.rarity,
        releaseDate: c.release_en!,
        baseStats: stats(c.base_stats, where),
        maxStats: stats(c.five_star_stats, where),
        growth: stats(c.stat_bonus, where),
        aptitudes: aptitudes(c.aptitude, where),
        skills: {
          unique: keepKnown(c.skills_unique, c),
          innate: keepKnown(c.skills_innate, c),
          awakening: keepKnown(c.skills_awakening_en ?? c.skills_awakening, c),
          event: keepKnown(c.skills_event, c),
        },
      }
    })
    .sort((a, b) => a.id - b.id)
}

const SURFACE: Record<number, G1Race['surface']> = { 1: 'turf', 2: 'dirt' }
const DIRECTION: Record<number, G1Race['direction']> = { 1: 'right', 2: 'left', 4: 'straight' }
const YEAR: Record<number, CareerSlot['year']> = { 1: 'junior', 2: 'classic', 3: 'senior' }

function buildG1Races(raw: RawRace[], instances: RawRaceInstance[]): G1Race[] {
  const careerByRace = new Map<number, CareerSlot[]>()
  for (const i of instances) {
    const year = YEAR[i.year]
    if (!year || !i.month) continue
    const slots = careerByRace.get(i.instance) ?? []
    slots.push({ year, month: i.month, half: i.half === 2 ? 'late' : 'early' })
    careerByRace.set(i.instance, slots)
  }

  // GameTora lists scenario-specific copies of some races with the same venue and
  // distance; keep one entry per (name, course), preferring the lowest id.
  const seen = new Set<string>()
  const out: G1Race[] = []
  for (const r of [...raw].sort((a, b) => a.id - b.id)) {
    if (r.grade !== 100 || !onGlobal(r.unreleased_servers)) continue
    const key = `${r.name_en}|${r.course_id}|${r.distance}`
    if (seen.has(key)) continue
    seen.add(key)

    const surface = SURFACE[r.terrain]
    const direction = DIRECTION[r.direction]
    if (!surface || !direction) throw new Error(`Unknown terrain/direction on race ${r.id}`)
    let trackName = TRACK_NAMES[r.track]
    if (!trackName) {
      warn(`Unknown track id ${r.track} (race ${r.id} ${r.name_en}); add it to TRACK_NAMES`)
      trackName = `Track ${r.track}`
    }
    out.push({
      id: r.id,
      raceId: r.race_id,
      name: r.name_en,
      track: { id: r.track, name: trackName },
      distance: r.distance,
      surface,
      direction,
      career: careerByRace.get(r.id) ?? [],
    })
  }

  const order = (r: G1Race) => {
    const c = r.career[0]
    if (!c) return Number.MAX_SAFE_INTEGER
    return Object.values(YEAR).indexOf(c.year) * 100 + c.month * 2 + (c.half === 'late' ? 1 : 0)
  }
  return out.sort((a, b) => order(a) - order(b) || a.id - b.id)
}

/** Affinity groups with at least two characters (a lone member can never pair up). */
function buildAffinityGroups(relations: RawRelation[], members: RawRelationMember[]): AffinityGroup[] {
  const byType = new Map<number, Set<number>>()
  for (const m of members) {
    if (typeof m.relation_type !== 'number' || typeof m.chara_id !== 'number') {
      throw new Error('Bad affinity member entry')
    }
    const set = byType.get(m.relation_type) ?? new Set()
    set.add(m.chara_id)
    byType.set(m.relation_type, set)
  }
  const out: AffinityGroup[] = []
  for (const r of relations) {
    if (typeof r.relation_type !== 'number' || typeof r.relation_point !== 'number') {
      throw new Error('Bad affinity group entry')
    }
    const characters = [...(byType.get(r.relation_type) ?? [])].sort((a, b) => a - b)
    if (characters.length >= 2) out.push({ id: r.relation_type, points: r.relation_point, characters })
  }
  return out.sort((a, b) => a.id - b.id)
}

/**
 * White spark factor groups (a factor id without its two star digits) for global skills, G1
 * races and scenarios. GameTora's factor list also covers JP-only ones, which a global export
 * can't have.
 */
function buildSparkFactors(data: unknown, skills: Skill[], g1Races: G1Race[]): SparkFactors {
  if (!data || typeof data !== 'object') throw new Error("factors is not an object; GameTora's format may have changed")
  const raw = data as RawFactors
  const skillIds = new Set(skills.map((s) => s.id))
  const raceName = new Map(g1Races.map((r) => [r.raceId, r.name]))
  const out: SparkFactors = { skills: [], races: [], scenarios: [] }
  for (const f of asArray<RawFactor>(raw.skill, 'factors.skill')) {
    const skillId = f.effects?.find((e) => e.type === 41)?.value_1[0]
    if (skillId === undefined) throw new Error(`Skill factor ${f.id} has no skill hint effect`)
    if (skillIds.has(skillId)) out.skills.push({ group: Number(f.id), skillId })
  }
  for (const f of asArray<RawFactor>(raw.race, 'factors.race')) {
    const race = raceName.get(Number(f.race_id))
    if (race) out.races.push({ group: Number(f.id), race })
  }
  for (const f of asArray<RawFactor>(raw.scenario, 'factors.scenario')) {
    if (f.name_en_gl) out.scenarios.push({ group: Number(f.id), name: f.name_en_gl })
  }
  out.skills.sort((a, b) => a.group - b.group)
  out.races.sort((a, b) => a.group - b.group)
  out.scenarios.sort((a, b) => a.group - b.group)
  return out
}

/** G1 saddles named like G1Race.name; saddles for races not on global are dropped. */
function buildWinSaddles(rawRaces: RawRace[], g1Races: G1Race[]): WinSaddle[] {
  const g1Names = new Set(g1Races.map((r) => r.name))
  const nameByInstance = new Map(rawRaces.map((r) => [r.id, r.name_en]))
  const out: WinSaddle[] = []
  for (const [id, instances] of Object.entries(G1_SADDLES)) {
    const names = instances.map((i) => nameByInstance.get(i))
    if (names.some((n) => n === undefined)) {
      warn(`G1 saddle ${id} points at race instance(s) GameTora doesn't list: ${instances.join(', ')}`)
      continue
    }
    const race = names.find((n) => g1Names.has(n!))
    if (race) out.push({ id: Number(id), race })
  }
  return out
}

// ---------------------------------------------------------------- checks

const MINIMUMS = { trainees: 50, skills: 300, g1Races: 20, affinityGroups: 500, skillFactors: 200, winSaddles: 20 }

function checkCounts(next: DataMeta['counts'], previous: DataMeta['counts'] | undefined) {
  for (const [name, min] of Object.entries(MINIMUMS) as [keyof typeof MINIMUMS, number][]) {
    if (next[name] < min) throw new Error(`Only ${next[name]} ${name}; expected at least ${min}`)
    const before = previous?.[name]
    if (before && next[name] < before * 0.9 && !ALLOW_SHRINK) {
      throw new Error(
        `${name} dropped from ${before} to ${next[name]} (>10%). ` +
          'If this is expected, rerun with ALLOW_SHRINK=1.',
      )
    }
  }
}

// ---------------------------------------------------------------- main

const asArray = <T>(value: unknown, key: string): T[] => {
  if (!Array.isArray(value)) throw new Error(`${key} is not a list; GameTora's format may have changed`)
  return value as T[]
}

async function readJson<T>(file: string): Promise<T | undefined> {
  return existsSync(file) ? (JSON.parse(await readFile(file, 'utf8')) as T) : undefined
}

/** Writes the file if its content differs. Returns true when it wrote. */
async function writeIfChanged(file: string, data: unknown): Promise<boolean> {
  const text = JSON.stringify(data, null, 2) + '\n'
  if (existsSync(file) && (await readFile(file, 'utf8')) === text) return false
  await writeFile(file, text)
  return true
}

async function main() {
  await mkdir(CACHE_DIR, { recursive: true })
  await mkdir(OUT_DIR, { recursive: true })

  const manifest = (await fetchJson(MANIFEST_URL)) as Record<string, string>
  const hashes = {} as Record<SourceKey, string>
  for (const key of SOURCE_KEYS) {
    const hash = manifest[key]
    if (!hash) throw new Error(`Manifest has no "${key}" entry; GameTora's format may have changed`)
    hashes[key] = hash
  }

  const state = await readJson<{ hashes: Record<string, string> }>(STATE_FILE)
  const unchanged = SOURCE_KEYS.every((k) => state?.hashes[k] === hashes[k])
  if (unchanged && existsSync(join(OUT_DIR, 'meta.json'))) {
    console.log('GameTora data unchanged since the last sync; nothing to do.')
    return
  }

  const [cards, rawSkills, races, instances, rawFactors, relations, relationMembers] = await Promise.all(
    SOURCE_KEYS.map((k) => loadSource(k, hashes[k])),
  )

  const skills = buildSkills(asArray<RawSkill>(rawSkills, 'skills'))
  const trainees = buildTrainees(asArray<RawCard>(cards, 'character-cards'), new Set(skills.map((s) => s.id)))
  const rawRaces = asArray<RawRace>(races, 'races')
  const g1Races = buildG1Races(rawRaces, asArray<RawRaceInstance>(instances, 'race_instances'))
  const affinityGroups = buildAffinityGroups(
    asArray<RawRelation>(relations, 'succession_relation'),
    asArray<RawRelationMember>(relationMembers, 'succession_relation_member'),
  )
  const sparkFactors = buildSparkFactors(rawFactors, skills, g1Races)
  const winSaddles = buildWinSaddles(rawRaces, g1Races)
  const counts = {
    trainees: trainees.length,
    skills: skills.length,
    g1Races: g1Races.length,
    affinityGroups: affinityGroups.length,
    skillFactors: sparkFactors.skills.length,
    winSaddles: winSaddles.length,
  }

  const metaFile = join(OUT_DIR, 'meta.json')
  const previousMeta = await readJson<DataMeta>(metaFile)
  checkCounts(counts, previousMeta?.counts)

  const changed = [
    (await writeIfChanged(join(OUT_DIR, 'trainees.json'), trainees)) && 'trainees',
    (await writeIfChanged(join(OUT_DIR, 'skills.json'), skills)) && 'skills',
    (await writeIfChanged(join(OUT_DIR, 'g1-races.json'), g1Races)) && 'G1 races',
    (await writeIfChanged(join(OUT_DIR, 'affinity.json'), affinityGroups)) && 'affinity groups',
    (await writeIfChanged(join(OUT_DIR, 'spark-factors.json'), sparkFactors)) && 'spark factors',
    (await writeIfChanged(join(OUT_DIR, 'win-saddles.json'), winSaddles)) && 'G1 saddles',
  ].filter(Boolean)

  if (changed.length || !previousMeta) {
    const meta: DataMeta = {
      source: 'GameTora',
      sourceUrl: `${BASE}/umamusume`,
      syncedAt: new Date().toISOString(),
      counts,
    }
    await writeIfChanged(metaFile, meta)
  }

  await writeFile(STATE_FILE, JSON.stringify({ hashes }, null, 2))

  const summary = changed.length
    ? `Updated ${changed.join(', ')}: ${counts.trainees} trainees, ${counts.skills} skills, ` +
      `${counts.g1Races} G1 races, ${counts.affinityGroups} affinity groups.`
    : 'GameTora files changed, but the global data is the same; nothing to commit.'
  console.log(summary)
  if (process.env.GITHUB_STEP_SUMMARY) {
    const lines = [`### GameTora sync`, summary, ...warnings.map((w) => `- ⚠️ ${w}`)]
    await writeFile(process.env.GITHUB_STEP_SUMMARY, lines.join('\n') + '\n', { flag: 'a' })
  }
}

main().catch((err) => {
  console.error(`::error::${err instanceof Error ? err.message : err}`)
  process.exit(1)
})
