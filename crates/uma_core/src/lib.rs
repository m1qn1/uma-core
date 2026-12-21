//! Veteran model, umadump parser, filter engine and affinity: the logic UmaGluer (through the
//! `uma_core_wasm` build) and UmaOverGlued share.
//!
//! It started as a port of UmaGluer's TypeScript `src/veterans/{model,umadump,filters,affinity}.ts`
//! and still matches it exactly (see `tests/oracle.rs`); where the TypeScript had a quirk, this
//! crate keeps it and says so.

pub mod affinity;
pub mod catalog;
pub mod filters;
pub mod gamedata;
#[cfg(feature = "bundled")]
pub mod inputs;
pub mod model;
pub mod umadump;

pub use affinity::{
    ParentG1Bonus, SHARED_G1_POINTS, TargetAffinity, best_target_affinity, g1_bonus,
    g1_bonus_parents, target_affinity,
};
pub use catalog::{
    Catalog, CatalogSources, CharacterOption, RaceOption, ScenarioOption, SkillOption,
};
pub use filters::{
    Condition, Filter, FilterContext, Scope, SparkCondition, SparkTarget, TargetContext,
    condition_value, filters_to_value, is_hidden, normalize_condition, parse_filters,
    parse_filters_value, parse_targets, passes_filter, spark_stars,
};
pub use gamedata::{GameData, GameDataSources};
pub use model::{BlueSpark, PinkSpark, TypedSpark, Uma, Veteran, WhiteKey, sort_by_acquired};
pub use umadump::{UmadumpError, UmadumpResult, read_umadump};
