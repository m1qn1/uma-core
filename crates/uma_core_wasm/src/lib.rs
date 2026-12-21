//! WebAssembly bindings of `uma_core` for UmaGluer, published to npm as `@m1qn1/uma-core`.
//!
//! The structs in [`shapes`] are UmaGluer's JSON shapes: what `readUmadump` returns and what the
//! web app keeps in `localStorage`. The TypeScript declarations are generated from them (tsify),
//! so the web app's types can't drift from what this crate reads and writes.
//!
//! Values cross the boundary as plain JS objects; a `None` becomes `null` unless the field is
//! optional (`?:` in TypeScript), which is left out.

pub mod shapes;

use serde::Serialize;
use serde::de::DeserializeOwned;
use uma_core::filters::condition_value;
use uma_core::{FilterContext, GameData, GameDataSources, TargetContext};
use wasm_bindgen::prelude::*;

use shapes::{
    FilterCondition, G1Bonus, ImportedVeteran, ListAffinity, TargetAffinity, UmadumpResult,
    VeteranFilter,
};

#[wasm_bindgen(typescript_custom_section)]
const TS_EXTRA: &str = r#"
import type { AffinityGroup, DataMeta, SparkFactors, Trainee, WinSaddle } from '../data/types'

/** Stars of one spark. */
export type Stars = 1 | 2 | 3
export type SparkCondition = Exclude<FilterCondition, { kind: 'affinity' }>
export type AffinityCondition = Extract<FilterCondition, { kind: 'affinity' }>

/** The generated files UmaCore reads, parsed (`@m1qn1/uma-core/data/<name>.json`). */
export interface GameDataFiles {
  trainees: Trainee[]
  affinity: AffinityGroup[]
  sparkFactors: SparkFactors
  winSaddles: WinSaddle[]
  meta: DataMeta
}
"#;

// Values cross as JSON text: `JSON.stringify`/`JSON.parse` plus serde_json are several times
// faster than walking the objects field by field (serde-wasm-bindgen), and they read
// numbers and `undefined` the way UmaGluer's localStorage round trip does.

fn from_js<T: DeserializeOwned>(what: &str, value: JsValue) -> Result<T, JsError> {
    let text: String = js_sys::JSON::stringify(&value)
        .ok()
        .and_then(|t| t.as_string())
        .ok_or_else(|| JsError::new(&format!("{what}: not JSON")))?;
    serde_json::from_str(&text).map_err(|e| JsError::new(&format!("{what}: {e}")))
}

fn to_js<T: Serialize + ?Sized>(value: &T) -> Result<JsValue, JsError> {
    let text = serde_json::to_string(value).map_err(|e| JsError::new(&e.to_string()))?;
    js_sys::JSON::parse(&text).map_err(|_| JsError::new("result is not JSON"))
}

fn veteran(value: JsValue) -> Result<uma_core::Veteran, JsError> {
    Ok(from_js::<ImportedVeteran>("veteran", value)?.into())
}

fn veterans(value: JsValue) -> Result<Vec<uma_core::Veteran>, JsError> {
    Ok(from_js::<Vec<ImportedVeteran>>("veterans", value)?
        .into_iter()
        .map(Into::into)
        .collect())
}

fn filters(value: JsValue) -> Result<Vec<uma_core::Filter>, JsError> {
    Ok(from_js::<Vec<VeteranFilter>>("filters", value)?
        .into_iter()
        .map(Into::into)
        .collect())
}

fn targets(value: JsValue) -> Result<Vec<i64>, JsError> {
    from_js("targets", value)
}

/// `new Date(ms).toISOString()`, or nothing where JS dates end (±8.64e15 ms).
fn iso_date(ms: i64) -> Option<String> {
    (ms.unsigned_abs() <= 8_640_000_000_000_000).then(|| {
        js_sys::Date::new(&JsValue::from_f64(ms as f64))
            .to_iso_string()
            .into()
    })
}

/// Game data plus everything that needs it: the umadump parser, filters and affinity.
#[wasm_bindgen]
pub struct UmaCore {
    data: GameData,
}

#[wasm_bindgen]
impl UmaCore {
    /// Indexes the generated game data. Throws when a file is missing or malformed.
    #[wasm_bindgen(constructor)]
    pub fn new(
        #[wasm_bindgen(unchecked_param_type = "GameDataFiles")] files: JsValue,
    ) -> Result<UmaCore, JsError> {
        let text = |key: &str| -> Result<String, JsError> {
            let value = js_sys::Reflect::get(&files, &JsValue::from_str(key))
                .ok()
                .filter(|v| !v.is_undefined())
                .ok_or_else(|| JsError::new(&format!("game data: {key} is missing")))?;
            js_sys::JSON::stringify(&value)
                .map(String::from)
                .map_err(|_| JsError::new(&format!("game data: {key} is not JSON")))
        };
        let (spark_factors, win_saddles, trainees, affinity, meta) = (
            text("sparkFactors")?,
            text("winSaddles")?,
            text("trainees")?,
            text("affinity")?,
            text("meta")?,
        );
        let data = GameData::from_json(GameDataSources {
            spark_factors: &spark_factors,
            win_saddles: &win_saddles,
            trainees: &trainees,
            affinity: &affinity,
            meta: &meta,
        })
        .map_err(|e| JsError::new(&format!("game data: {e}")))?;
        Ok(UmaCore { data })
    }

    /// When the game data was synced from GameTora (`meta.json`).
    #[wasm_bindgen(getter, js_name = syncedAt)]
    pub fn synced_at(&self) -> String {
        self.data.synced_at.clone()
    }

    /// Reads an umadump export (the parsed JSON). Throws with a readable message when it isn't
    /// a veteran export. Veterans come in file order.
    #[wasm_bindgen(js_name = readUmadump, unchecked_return_type = "UmadumpResult")]
    pub fn read_umadump(
        &self,
        #[wasm_bindgen(unchecked_param_type = "unknown")] json: JsValue,
    ) -> Result<JsValue, JsError> {
        let json: serde_json::Value = from_js("umadump", json)
            .map_err(|_| JsError::new(&uma_core::UmadumpError.to_string()))?;
        let parsed =
            uma_core::read_umadump(&json, &self.data).map_err(|e| JsError::new(&e.to_string()))?;
        to_js(&UmadumpResult::from_core(parsed, iso_date))
    }

    /// The character a trainee (card) belongs to.
    #[wasm_bindgen(js_name = characterOf, unchecked_return_type = "number | undefined")]
    pub fn character_of(&self, trainee_id: f64) -> JsValue {
        self.data
            .character_of(trainee_id as i64)
            .map_or(JsValue::UNDEFINED, |c| JsValue::from_f64(c as f64))
    }

    /// For each veteran, whether it passes at least one active filter (is kept, so UmaGluer
    /// hides it). Affinity conditions are scored against `targets` (character ids).
    #[wasm_bindgen(js_name = hiddenFlags, unchecked_return_type = "boolean[]")]
    pub fn hidden_flags(
        &self,
        #[wasm_bindgen(unchecked_param_type = "ImportedVeteran[]")] veterans: JsValue,
        #[wasm_bindgen(unchecked_param_type = "VeteranFilter[]")] filters: JsValue,
        #[wasm_bindgen(unchecked_param_type = "number[]")] targets: JsValue,
    ) -> Result<JsValue, JsError> {
        let (vets, filters, targets) = (
            self::veterans(veterans)?,
            self::filters(filters)?,
            self::targets(targets)?,
        );
        let ctx = self.context(&targets);
        let flags: Vec<bool> = vets
            .iter()
            .map(|v| uma_core::is_hidden(v, &filters, &ctx))
            .collect();
        to_js(&flags)
    }

    /// For each veteran, its best score over the targets and its G1 bonus: one call for a
    /// whole list instead of two per row.
    #[wasm_bindgen(js_name = listAffinities, unchecked_return_type = "ListAffinity[]")]
    pub fn list_affinities(
        &self,
        #[wasm_bindgen(unchecked_param_type = "ImportedVeteran[]")] veterans: JsValue,
        #[wasm_bindgen(unchecked_param_type = "number[]")] targets: JsValue,
    ) -> Result<JsValue, JsError> {
        let (vets, targets) = (self::veterans(veterans)?, self::targets(targets)?);
        let rows: Vec<ListAffinity> = vets
            .iter()
            .map(|v| ListAffinity {
                best: uma_core::best_target_affinity(&self.data, v, &targets).map(Into::into),
                g1: uma_core::g1_bonus(v),
            })
            .collect();
        to_js(&rows)
    }

    /// Whether the veteran passes at least one active filter.
    #[wasm_bindgen(js_name = isHidden)]
    pub fn is_hidden(
        &self,
        #[wasm_bindgen(unchecked_param_type = "ImportedVeteran")] veteran: JsValue,
        #[wasm_bindgen(unchecked_param_type = "VeteranFilter[]")] filters: JsValue,
        #[wasm_bindgen(unchecked_param_type = "number[]")] targets: JsValue,
    ) -> Result<bool, JsError> {
        let (v, filters, targets) = (
            self::veteran(veteran)?,
            self::filters(filters)?,
            self::targets(targets)?,
        );
        Ok(uma_core::is_hidden(&v, &filters, &self.context(&targets)))
    }

    /// Whether the veteran meets every condition of the filter (its `active` flag is ignored).
    #[wasm_bindgen(js_name = passesFilter)]
    pub fn passes_filter(
        &self,
        #[wasm_bindgen(unchecked_param_type = "VeteranFilter")] filter: JsValue,
        #[wasm_bindgen(unchecked_param_type = "ImportedVeteran")] veteran: JsValue,
        #[wasm_bindgen(unchecked_param_type = "number[]")] targets: JsValue,
    ) -> Result<bool, JsError> {
        let filter: uma_core::Filter = from_js::<VeteranFilter>("filter", filter)?.into();
        let (v, targets) = (self::veteran(veteran)?, self::targets(targets)?);
        Ok(uma_core::passes_filter(
            &filter,
            &v,
            &self.context(&targets),
        ))
    }

    /// The value a condition compares against its minimum: spark stars, or the affinity score.
    #[wasm_bindgen(js_name = conditionValue)]
    pub fn condition_value(
        &self,
        #[wasm_bindgen(unchecked_param_type = "FilterCondition")] condition: JsValue,
        #[wasm_bindgen(unchecked_param_type = "ImportedVeteran")] veteran: JsValue,
        #[wasm_bindgen(unchecked_param_type = "number[]")] targets: JsValue,
    ) -> Result<f64, JsError> {
        let c: uma_core::Condition = from_js::<FilterCondition>("condition", condition)?.into();
        let (v, targets) = (self::veteran(veteran)?, self::targets(targets)?);
        Ok(condition_value(&c, &v, &self.context(&targets)) as f64)
    }

    /// The affinity score the list shows and filters compare: with `includeTargets`, the best
    /// score over the targets; otherwise (or when no target can be scored) the G1 bonus alone.
    #[wasm_bindgen(js_name = affinityScore)]
    pub fn affinity_score(
        &self,
        #[wasm_bindgen(unchecked_param_type = "ImportedVeteran")] veteran: JsValue,
        #[wasm_bindgen(unchecked_param_type = "number[]")] targets: JsValue,
        include_targets: bool,
    ) -> Result<f64, JsError> {
        let (v, targets) = (self::veteran(veteran)?, self::targets(targets)?);
        Ok(self.context(&targets).affinity(&v, include_targets) as f64)
    }

    /// The veteran's parent affinity for a target trainee (character id), or `undefined` when
    /// the target is the veteran's own character or the veteran's card is unknown.
    #[wasm_bindgen(js_name = targetAffinity, unchecked_return_type = "TargetAffinity | undefined")]
    pub fn target_affinity(
        &self,
        #[wasm_bindgen(unchecked_param_type = "ImportedVeteran")] veteran: JsValue,
        target_character_id: f64,
    ) -> Result<JsValue, JsError> {
        let v = self::veteran(veteran)?;
        match uma_core::target_affinity(&self.data, &v, target_character_id as i64) {
            Some(a) => to_js(&TargetAffinity::from(a)),
            None => Ok(JsValue::UNDEFINED),
        }
    }

    /// The best score over the targets (the earlier target on a tie), or `undefined` when none
    /// can be scored.
    #[wasm_bindgen(js_name = bestTargetAffinity, unchecked_return_type = "TargetAffinity | undefined")]
    pub fn best_target_affinity(
        &self,
        #[wasm_bindgen(unchecked_param_type = "ImportedVeteran")] veteran: JsValue,
        #[wasm_bindgen(unchecked_param_type = "number[]")] targets: JsValue,
    ) -> Result<JsValue, JsError> {
        let (v, targets) = (self::veteran(veteran)?, self::targets(targets)?);
        match uma_core::best_target_affinity(&self.data, &v, &targets) {
            Some(a) => to_js(&TargetAffinity::from(a)),
            None => Ok(JsValue::UNDEFINED),
        }
    }
}

impl UmaCore {
    fn context<'a>(&'a self, targets: &'a [i64]) -> TargetContext<'a> {
        TargetContext {
            data: &self.data,
            targets,
        }
    }
}

/// Parses the stored filters (`localStorage["umagluer.filters"]`). Anything unreadable is
/// dropped instead of failing; text that isn't JSON gives no filters.
#[wasm_bindgen(js_name = parseFilters, unchecked_return_type = "VeteranFilter[]")]
pub fn parse_filters(text: &str) -> Result<JsValue, JsError> {
    let filters: Vec<VeteranFilter> = uma_core::parse_filters(text)
        .iter()
        .map(VeteranFilter::from)
        .collect();
    to_js(&filters)
}

/// Parses the stored target trainees (`localStorage["umagluer.targets"]`): character ids,
/// integers only, each once.
#[wasm_bindgen(js_name = parseTargets, unchecked_return_type = "number[]")]
pub fn parse_targets(text: &str) -> Result<JsValue, JsError> {
    to_js(&uma_core::parse_targets(text))
}

/// Stars of the condition's spark, summed over the umamusume in its scope (0 when absent).
#[wasm_bindgen(js_name = sparkStars)]
pub fn spark_stars(
    #[wasm_bindgen(unchecked_param_type = "ImportedVeteran")] veteran: JsValue,
    #[wasm_bindgen(unchecked_param_type = "SparkCondition")] condition: JsValue,
) -> Result<f64, JsError> {
    let v = self::veteran(veteran)?;
    match from_js::<FilterCondition>("condition", condition)?.into() {
        uma_core::Condition::Spark(c) => Ok(uma_core::spark_stars(&v, &c) as f64),
        uma_core::Condition::Affinity { .. } => Err(JsError::new(
            "condition: an affinity condition has no stars",
        )),
    }
}

/// The trainee-independent part of affinity: shared G1 wins between the veteran and each parent.
#[wasm_bindgen(js_name = g1Bonus, unchecked_return_type = "G1Bonus")]
pub fn g1_bonus(
    #[wasm_bindgen(unchecked_param_type = "ImportedVeteran")] veteran: JsValue,
) -> Result<JsValue, JsError> {
    to_js(&G1Bonus::from(&self::veteran(veteran)?))
}

/// Points per G1 race won by both umamusume in a pair.
#[wasm_bindgen(js_name = sharedG1Points)]
pub fn shared_g1_points() -> f64 {
    uma_core::SHARED_G1_POINTS as f64
}
