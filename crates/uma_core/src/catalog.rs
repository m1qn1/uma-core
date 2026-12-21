//! What a filter editor picks from, and how a filter reads: the same lists UmaGluer builds in
//! `src/veterans/catalog.ts` (white skills, G1 races, scenarios, characters) and its
//! `describeFilter` text. UmaOverGlued uses this to edit filters natively; UmaGluer keeps its
//! own TypeScript catalog over the same data files.

use std::collections::HashMap;

use serde::Deserialize;

use crate::filters::{Condition, Filter, Scope, SparkTarget};
use crate::model::WhiteKey;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SkillOption {
    pub id: i64,
    pub name: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RaceOption {
    /// Variants of a race share the name, and race sparks are keyed by it.
    pub name: String,
    /// e.g. "Tokyo · 2400m turf"
    pub detail: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ScenarioOption {
    /// Factor group id, as stored in scenario white sparks.
    pub id: i64,
    pub name: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CharacterOption {
    pub id: i64,
    pub name: String,
}

#[derive(Debug)]
pub struct Catalog {
    /// Skills that can be a white spark (rarity 1 with a cost), by name.
    pub white_skills: Vec<SkillOption>,
    /// G1 races merged by name, alphabetical.
    pub races: Vec<RaceOption>,
    /// Scenarios that give a white spark, in release order.
    pub scenarios: Vec<ScenarioOption>,
    /// Characters with a released trainee, by name.
    pub characters: Vec<CharacterOption>,
    /// Every skill, so saved filters still read well.
    skill_names: HashMap<i64, String>,
    /// Every character, released or not.
    character_names: HashMap<i64, String>,
}

/// The raw JSON files in `data/gametora/`.
pub struct CatalogSources<'a> {
    pub skills: &'a str,
    pub g1_races: &'a str,
    pub spark_factors: &'a str,
    pub trainees: &'a str,
}

#[derive(Deserialize)]
struct SkillJson {
    id: i64,
    name: String,
    rarity: i64,
    cost: Option<i64>,
}

#[derive(Deserialize)]
struct TrackJson {
    name: String,
}

#[derive(Deserialize)]
struct G1RaceJson {
    name: String,
    track: TrackJson,
    distance: i64,
    surface: String,
}

#[derive(Deserialize)]
struct ScenarioJson {
    group: i64,
    name: String,
}

#[derive(Deserialize)]
struct SparkFactorsJson {
    scenarios: Vec<ScenarioJson>,
}

#[derive(Deserialize)]
struct TraineeJson {
    #[serde(rename = "characterId")]
    character_id: i64,
    name: String,
    #[serde(rename = "releaseDate")]
    release_date: String,
}

/// Case-insensitive, close enough to `localeCompare` for English names.
fn by_name(a: &str, b: &str) -> std::cmp::Ordering {
    a.to_lowercase()
        .cmp(&b.to_lowercase())
        .then_with(|| a.cmp(b))
}

impl Catalog {
    /// The catalog of the data bundled into the binary, with the trainees released by today.
    #[cfg(feature = "bundled")]
    pub fn bundled() -> &'static Catalog {
        static CATALOG: std::sync::OnceLock<Catalog> = std::sync::OnceLock::new();
        CATALOG.get_or_init(|| {
            Catalog::from_json(
                CatalogSources {
                    skills: include_str!("../../../data/gametora/skills.json"),
                    g1_races: include_str!("../../../data/gametora/g1-races.json"),
                    spark_factors: include_str!("../../../data/gametora/spark-factors.json"),
                    trainees: include_str!("../../../data/gametora/trainees.json"),
                },
                &today_utc(),
            )
            .expect("bundled game data is valid")
        })
    }

    /// `today` is "YYYY-MM-DD": trainees released after it are not offered as targets.
    pub fn from_json(src: CatalogSources<'_>, today: &str) -> Result<Catalog, serde_json::Error> {
        let skills: Vec<SkillJson> = serde_json::from_str(src.skills)?;
        let races: Vec<G1RaceJson> = serde_json::from_str(src.g1_races)?;
        let factors: SparkFactorsJson = serde_json::from_str(src.spark_factors)?;
        let trainees: Vec<TraineeJson> = serde_json::from_str(src.trainees)?;

        // Gold skills can't be sparked (only their white version is inherited); costless ones
        // are scenario/event bonuses.
        let mut white_skills: Vec<SkillOption> = skills
            .iter()
            .filter(|s| s.rarity == 1 && s.cost.is_some())
            .map(|s| SkillOption {
                id: s.id,
                name: s.name.clone(),
            })
            .collect();
        white_skills.sort_by(|a, b| by_name(&a.name, &b.name));

        let mut merged: Vec<RaceOption> = Vec::new();
        for r in races {
            if !merged.iter().any(|m| m.name == r.name) {
                merged.push(RaceOption {
                    detail: format!("{} · {}m {}", r.track.name, r.distance, r.surface),
                    name: r.name,
                });
            }
        }
        merged.sort_by(|a, b| by_name(&a.name, &b.name));

        let mut characters: Vec<CharacterOption> = Vec::new();
        for t in trainees.iter().filter(|t| t.release_date.as_str() <= today) {
            if !characters.iter().any(|c| c.id == t.character_id) {
                characters.push(CharacterOption {
                    id: t.character_id,
                    name: t.name.clone(),
                });
            }
        }
        characters.sort_by(|a, b| by_name(&a.name, &b.name));

        Ok(Catalog {
            white_skills,
            races: merged,
            scenarios: factors
                .scenarios
                .into_iter()
                .map(|s| ScenarioOption {
                    id: s.group,
                    name: s.name,
                })
                .collect(),
            characters,
            skill_names: skills.into_iter().map(|s| (s.id, s.name)).collect(),
            character_names: trainees
                .into_iter()
                .map(|t| (t.character_id, t.name))
                .collect(),
        })
    }

    pub fn skill_name(&self, id: i64) -> String {
        self.skill_names
            .get(&id)
            .cloned()
            .unwrap_or_else(|| format!("Unknown skill #{id}"))
    }

    pub fn scenario_name(&self, id: i64) -> String {
        self.scenarios
            .iter()
            .find(|s| s.id == id)
            .map_or_else(|| format!("Unknown scenario #{id}"), |s| s.name.clone())
    }

    pub fn character_name(&self, id: i64) -> String {
        self.character_names
            .get(&id)
            .cloned()
            .unwrap_or_else(|| format!("Unknown umamusume #{id}"))
    }

    pub fn spark_name(&self, target: &SparkTarget) -> String {
        match target {
            SparkTarget::Blue(b) => b.label().to_owned(),
            SparkTarget::Pink(p) => p.label().to_owned(),
            SparkTarget::White(WhiteKey::Skill(id)) => self.skill_name(*id),
            SparkTarget::White(WhiteKey::Race(name)) => name.clone(),
            SparkTarget::White(WhiteKey::Scenario(id)) => self.scenario_name(*id),
        }
    }

    /// UmaGluer's `describeCondition`: "Total Speed ≥ 3★", "Affinity ≥ 51 (G1 only)".
    pub fn describe_condition(&self, c: &Condition) -> String {
        match c {
            Condition::Affinity {
                value,
                include_targets,
            } => format!(
                "Affinity ≥ {value} ({})",
                if *include_targets {
                    "with targets"
                } else {
                    "G1 only"
                }
            ),
            Condition::Spark(s) => {
                let scope = match s.scope {
                    Scope::Total => "Total",
                    Scope::Veteran => "Veteran",
                };
                format!("{scope} {} ≥ {}★", self.spark_name(&s.target), s.stars)
            }
        }
    }

    /// UmaGluer's `describeFilter`: the conditions joined by " · ".
    pub fn describe_filter(&self, f: &Filter) -> String {
        f.conditions
            .iter()
            .map(|c| self.describe_condition(c))
            .collect::<Vec<_>>()
            .join(" · ")
    }
}

/// Today's UTC date as "YYYY-MM-DD", like `new Date().toISOString().slice(0, 10)`.
pub fn today_utc() -> String {
    let secs = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| d.as_secs());
    let (y, m, d) = civil_from_days((secs / 86_400) as i64);
    format!("{y:04}-{m:02}-{d:02}")
}

/// Days since 1970-01-01 → (year, month, day), proleptic Gregorian (H. Hinnant's algorithm).
fn civil_from_days(z: i64) -> (i64, u32, u32) {
    let z = z + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let m = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    let y = yoe + era * 400 + i64::from(m <= 2);
    (y, m, d)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::filters::parse_filters;

    #[test]
    fn dates() {
        assert_eq!(civil_from_days(0), (1970, 1, 1));
        assert_eq!(civil_from_days(19_723), (2024, 1, 1));
        assert_eq!(civil_from_days(20_513), (2026, 3, 1));
        assert_eq!(civil_from_days(-1), (1969, 12, 31));
    }

    #[cfg(feature = "bundled")]
    #[test]
    fn bundled_lists_and_descriptions() {
        let c = Catalog::bundled();
        assert!(c.white_skills.len() > 100);
        assert!(
            c.white_skills
                .windows(2)
                .all(|w| by_name(&w[0].name, &w[1].name).is_le())
        );
        assert!(
            c.races
                .iter()
                .any(|r| r.name == "Tokyo Yushun (Japanese Derby)")
        );
        assert!(
            c.scenarios
                .iter()
                .any(|s| s.id == 30001 && s.name == "URA Finale")
        );
        assert!(
            c.characters
                .iter()
                .any(|ch| ch.id == 1001 && ch.name == "Special Week")
        );
        let names: Vec<_> = c.races.iter().map(|r| &r.name).collect();
        let mut dedup = names.clone();
        dedup.dedup();
        assert_eq!(names, dedup, "races merged by name");

        let f = &parse_filters(
            r#"[{"id":"a","name":"A","conditions":[
              {"kind":"blue","spark":"speed","scope":"total","stars":3},
              {"kind":"scenario","scenarioId":30001,"scope":"veteran","stars":1},
              {"kind":"skill","skillId":-5,"stars":2},
              {"kind":"affinity","value":51}
            ]}]"#,
        )[0];
        assert_eq!(
            c.describe_filter(f),
            "Total Speed ≥ 3★ · Veteran URA Finale ≥ 1★ · Total Unknown skill #-5 ≥ 2★ · \
             Affinity ≥ 51 (G1 only)"
        );
    }
}
