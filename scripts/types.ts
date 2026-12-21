// Shapes of the generated files in data/gametora/. Written by scripts/sync-gametora.ts and
// shipped in the npm package as data/types.d.ts (@m1qn1/uma-core/types), so keep it type-only.

export type AptitudeGrade = 'S' | 'A' | 'B' | 'C' | 'D' | 'E' | 'F' | 'G'

export interface Stats {
  speed: number
  stamina: number
  power: number
  guts: number
  wit: number
}

export interface Aptitudes {
  surface: { turf: AptitudeGrade; dirt: AptitudeGrade }
  distance: { short: AptitudeGrade; mile: AptitudeGrade; medium: AptitudeGrade; long: AptitudeGrade }
  strategy: { front: AptitudeGrade; pace: AptitudeGrade; late: AptitudeGrade; end: AptitudeGrade }
}

/** A trainable card (character + outfit) released on the global server. */
export interface Trainee {
  id: number
  characterId: number
  name: string
  /** Global outfit title, e.g. "[Special Dreamer]". */
  title: string
  /** Initial star rarity (1-3). */
  rarity: number
  /** Global release date, YYYY-MM-DD. Can be in the future for announced banners. */
  releaseDate: string
  baseStats: Stats
  /** Stats at 5 stars. */
  maxStats: Stats
  /** Growth bonus in percent. */
  growth: Stats
  aptitudes: Aptitudes
  /** Skill ids, all resolvable in skills.json. */
  skills: {
    unique: number[]
    innate: number[]
    awakening: number[]
    event: number[]
  }
}

export interface InheritedSkill {
  id: number
  name: string
  description: string
  rarity: number
  cost: number | null
}

/** A skill available on the global server. */
export interface Skill {
  id: number
  /** Official global name. */
  name: string
  description: string
  rarity: number
  cost: number | null
  iconId: number
  /** GameTora's raw filter tags (e.g. distance / strategy codes). */
  tags: string[]
  /** Inherited (legacy) version of a unique skill, if any. */
  inherited: InheritedSkill | null
}

export type Surface = 'turf' | 'dirt'
export type Direction = 'right' | 'left' | 'straight'
export type CareerYear = 'junior' | 'classic' | 'senior'

export interface CareerSlot {
  year: CareerYear
  month: number
  half: 'early' | 'late'
}

/**
 * A G1 race on the global server. The same race can appear more than once with a
 * different venue or distance (e.g. renovation years); group by `name` to merge them.
 */
export interface G1Race {
  id: number
  raceId: number
  name: string
  track: { id: number; name: string }
  distance: number
  surface: Surface
  direction: Direction
  /** When the race can be run in a regular career. Empty for alternate-venue variants. */
  career: CareerSlot[]
}

/**
 * A group of characters with a real-life connection (same stable, rivals, …). Each group
 * that contains every character in a pairing adds its points to that pairing's affinity.
 */
export interface AffinityGroup {
  id: number
  points: number
  /** Character ids (Trainee.characterId), at least two. */
  characters: number[]
}

/**
 * How the game (and so umadump exports) encodes white sparks: a factor id is the factor group
 * times 100 plus its stars. Blue, pink and green groups follow a fixed scheme and aren't listed.
 */
export interface SparkFactors {
  skills: { group: number; skillId: number }[]
  /** `race` matches G1Race.name. */
  races: { group: number; race: string }[]
  /** Scenario sparks (e.g. "URA Finale"), given for finishing a career in that scenario. */
  scenarios: { group: number; name: string }[]
}

/** A saddle a veteran gets for winning a G1, as listed in umadump exports. */
export interface WinSaddle {
  id: number
  /** Matches G1Race.name. */
  race: string
}

export interface DataMeta {
  source: string
  sourceUrl: string
  syncedAt: string
  counts: {
    trainees: number
    skills: number
    g1Races: number
    affinityGroups: number
    skillFactors: number
    winSaddles: number
  }
}
