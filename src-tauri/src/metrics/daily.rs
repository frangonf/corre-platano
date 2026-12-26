//! Daily CTL/ATL/TSB recurrence for one selected load method.
//!
//! Discrete `1/N` recurrence (CTL 42, ATL 7). Every day from the series
//! start decays the recorded-load model; days without entries are `no_entry`
//! (decayed, never asserted rest) and days with a known session that lacks
//! the selected method are `known_partial`. Deterministic and idempotent:
//! the same inputs always rebuild the same rows.

use serde::{Deserialize, Serialize};

use super::{DAILY_SERIES_VERSION, HR_RESERVE_TRIMP_METHOD, MetricQualityFlag, SESSION_RPE_METHOD};

pub const CTL_TIME_CONSTANT_DAYS: f64 = 42.0;
pub const ATL_TIME_CONSTANT_DAYS: f64 = 7.0;

pub const METHOD_HR_RESERVE_TRIMP: &str = HR_RESERVE_TRIMP_METHOD;
pub const METHOD_SESSION_RPE: &str = SESSION_RPE_METHOD;

pub const DAILY_LOAD_METHODS: [&str; 2] = [METHOD_HR_RESERVE_TRIMP, METHOD_SESSION_RPE];
const SESSION_RPE_JOURNAL_AGGREGATION_VERSION: &str = "2";

/// Cache identity for a daily series, including both recurrence and selected
/// load-calculator versions. Changing either forces a rebuild.
pub fn series_method_version(method: &str) -> String {
    let load_version = match method {
        METHOD_HR_RESERVE_TRIMP => super::HR_RESERVE_TRIMP_VERSION,
        METHOD_SESSION_RPE => super::SESSION_RPE_VERSION,
        _ => "unknown",
    };
    if method == METHOD_SESSION_RPE {
        format!(
            "daily-{DAILY_SERIES_VERSION};load-{load_version};journal-{SESSION_RPE_JOURNAL_AGGREGATION_VERSION}"
        )
    } else {
        format!("daily-{DAILY_SERIES_VERSION};load-{load_version}")
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DayKind {
    /// No session journal entry: the recorded-load model decays but the day
    /// is never asserted as confirmed rest.
    NoEntry,
    /// At least one known session lacks the selected method.
    KnownPartial,
    /// Every known session on the day has an eligible load for the method.
    Full,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DailyLoadRow {
    pub local_date: String,
    pub load: f64,
    pub ctl: f64,
    pub atl: f64,
    pub tsb: f64,
    pub day_kind: DayKind,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DailySeries {
    pub method: String,
    pub method_version: String,
    pub rows: Vec<DailyLoadRow>,
    /// True when no owner seed preceded the series start.
    pub seeded_from_zero: bool,
}

/// One day's journal input: `load = None` marks a known session without the
/// selected method.
#[derive(Clone, Debug, PartialEq)]
pub struct DailyLoadInput {
    pub local_date: String,
    pub load: Option<f64>,
    /// A value can be retained for inspection while remaining ineligible for
    /// full-history interpretation (for example, below the HR coverage gate).
    pub partial: bool,
}

/// Dated owner seed for the recurrence.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LoadSeed {
    pub method: String,
    pub effective_date: String,
    pub ctl: f64,
    pub atl: f64,
}

/// Rebuild the whole series deterministically from journal inputs.
///
/// `as_of_date` bounds the series so Today always reflects the current day;
/// days after the last entry decay toward zero without asserting rest.
pub fn rebuild_daily_series(
    method: &str,
    inputs: &[DailyLoadInput],
    seed: Option<&LoadSeed>,
    as_of_date: &str,
) -> DailySeries {
    let seed = seed.filter(|s| s.method == method);
    let mut dated: Vec<&DailyLoadInput> = inputs.iter().collect();
    dated.sort_by(|a, b| a.local_date.cmp(&b.local_date));

    let series_start = seed
        .map(|seed| seed.effective_date.clone())
        .or_else(|| dated.first().map(|input| input.local_date.clone()));
    let Some(series_start) = series_start else {
        return DailySeries {
            method: method.to_owned(),
            method_version: series_method_version(method),
            rows: Vec::new(),
            seeded_from_zero: true,
        };
    };
    if as_of_date < series_start.as_str() {
        return DailySeries {
            method: method.to_owned(),
            method_version: series_method_version(method),
            rows: Vec::new(),
            seeded_from_zero: seed.is_none(),
        };
    }

    // Collapse inputs per day, remembering partial knowledge.
    let mut by_day: Vec<(String, f64, usize, usize)> = Vec::new(); // date, load sum, known, complete
    for input in &dated {
        // The seed already represents everything before its effective date.
        if input.local_date < series_start {
            continue;
        }
        if input.local_date.as_str() > as_of_date {
            break;
        }
        match by_day.last_mut() {
            Some(last) if last.0 == input.local_date => {
                last.1 += input.load.unwrap_or(0.0);
                last.2 += 1;
                if input.load.is_some() && !input.partial {
                    last.3 += 1;
                }
            }
            _ => by_day.push((
                input.local_date.clone(),
                input.load.unwrap_or(0.0),
                1,
                usize::from(input.load.is_some() && !input.partial),
            )),
        }
    }

    // Seed state immediately before the first day.
    let (mut ctl, mut atl) = seed.map(|seed| (seed.ctl, seed.atl)).unwrap_or((0.0, 0.0));
    let seeded_from_zero = seed.is_none();

    let mut rows = Vec::new();
    let mut day_index = 0;
    let mut current = series_start.clone();
    loop {
        if current.as_str() > as_of_date {
            break;
        }
        let mut load = 0.0;
        let mut day_kind = DayKind::NoEntry;
        if day_index < by_day.len() && by_day[day_index].0 == current {
            let (_, day_load, known, with_method) = by_day[day_index];
            load = day_load;
            day_kind = if with_method == known {
                DayKind::Full
            } else {
                DayKind::KnownPartial
            };
            day_index += 1;
        }
        // TSB reads yesterday's state by definition.
        let tsb = ctl - atl;
        ctl = ctl + (load - ctl) / CTL_TIME_CONSTANT_DAYS;
        atl = atl + (load - atl) / ATL_TIME_CONSTANT_DAYS;
        rows.push(DailyLoadRow {
            local_date: current.to_owned(),
            load,
            ctl,
            atl,
            tsb,
            day_kind,
        });
        current = next_date(&current);
    }

    DailySeries {
        method: method.to_owned(),
        method_version: series_method_version(method),
        rows,
        seeded_from_zero,
    }
}

impl DailySeries {
    pub fn quality_flags(&self) -> Vec<MetricQualityFlag> {
        let mut flags = Vec::new();
        if self.seeded_from_zero && !self.rows.is_empty() {
            flags.push(MetricQualityFlag::SeededFromZero);
        }
        if self
            .rows
            .iter()
            .any(|row| row.day_kind == DayKind::KnownPartial)
        {
            flags.push(MetricQualityFlag::PartialHistory);
        }
        flags
    }
}

/// Next calendar date in proleptic-Gregorian YYYY-MM-DD (all library local
/// dates use this shape, so plain arithmetic on civil dates is exact).
fn next_date(date: &str) -> String {
    let year: i64 = date[0..4].parse().unwrap_or(1970);
    let month: i64 = date[5..7].parse().unwrap_or(1);
    let day: i64 = date[8..10].parse().unwrap_or(1);
    let days_in_month = [
        31,
        if is_leap_year(year) { 29 } else { 28 },
        31,
        30,
        31,
        30,
        31,
        31,
        30,
        31,
        30,
        31,
    ];
    let (mut year, mut month, mut day) = (year, month, day + 1);
    if day > days_in_month[(month - 1) as usize] {
        day = 1;
        month += 1;
        if month > 12 {
            month = 1;
            year += 1;
        }
    }
    format!("{year:04}-{month:02}-{day:02}")
}

fn is_leap_year(year: i64) -> bool {
    (year % 4 == 0 && year % 100 != 0) || year % 400 == 0
}

#[cfg(test)]
mod tests {
    use super::*;

    fn input(date: &str, load: Option<f64>) -> DailyLoadInput {
        DailyLoadInput {
            local_date: date.to_owned(),
            load,
            partial: false,
        }
    }

    #[test]
    fn day_kind_serialization_matches_storage_and_frontend_contract() {
        assert_eq!(
            serde_json::to_string(&DayKind::NoEntry).unwrap(),
            "\"no_entry\""
        );
        assert_eq!(
            serde_json::to_string(&DayKind::KnownPartial).unwrap(),
            "\"known_partial\""
        );
    }

    #[test]
    fn zero_seed_recurrence_matches_manual_math() {
        // Day 1: load 100 → CTL = 0 + (100-0)/42, ATL = 0 + (100-0)/7.
        // TSB reads yesterday: 0.
        let series = rebuild_daily_series(
            METHOD_HR_RESERVE_TRIMP,
            &[input("2026-01-01", Some(100.0))],
            None,
            "2026-01-01",
        );
        assert!(series.seeded_from_zero);
        assert_eq!(series.rows.len(), 1);
        let row = &series.rows[0];
        assert!((row.ctl - 100.0 / 42.0).abs() < 1e-12);
        assert!((row.atl - 100.0 / 7.0).abs() < 1e-12);
        assert!((row.tsb - 0.0).abs() < 1e-12);
        assert_eq!(row.day_kind, DayKind::Full);
    }

    #[test]
    fn empty_days_decay_without_asserting_rest() {
        let series = rebuild_daily_series(
            METHOD_SESSION_RPE,
            &[input("2026-01-01", Some(100.0))],
            None,
            "2026-01-03",
        );
        assert_eq!(series.rows.len(), 3);
        assert_eq!(series.rows[1].day_kind, DayKind::NoEntry);
        assert_eq!(series.rows[1].load, 0.0);
        // Decay continues: CTL strictly decreases, never resets.
        assert!(series.rows[1].ctl < series.rows[0].ctl);
        assert!(series.rows[2].ctl < series.rows[1].ctl);
    }

    #[test]
    fn known_session_without_method_marks_the_day_partial() {
        let series = rebuild_daily_series(
            METHOD_SESSION_RPE,
            &[input("2026-01-01", Some(50.0)), input("2026-01-02", None)],
            None,
            "2026-01-02",
        );
        assert_eq!(series.rows[1].day_kind, DayKind::KnownPartial);
        assert!(
            series
                .quality_flags()
                .contains(&MetricQualityFlag::PartialHistory)
        );
    }

    #[test]
    fn below_gate_load_is_retained_but_marks_the_day_partial() {
        let series = rebuild_daily_series(
            METHOD_HR_RESERVE_TRIMP,
            &[DailyLoadInput {
                local_date: "2026-01-01".to_owned(),
                load: Some(50.0),
                partial: true,
            }],
            None,
            "2026-01-01",
        );
        assert_eq!(series.rows[0].load, 50.0);
        assert_eq!(series.rows[0].day_kind, DayKind::KnownPartial);
        assert!(
            series
                .quality_flags()
                .contains(&MetricQualityFlag::PartialHistory)
        );
    }

    #[test]
    fn earlier_history_does_not_hide_entries_on_or_after_the_seed_date() {
        let series = rebuild_daily_series(
            METHOD_SESSION_RPE,
            &[
                input("2026-01-02", Some(40.)),
                input("2025-12-10", Some(999.)),
                input("2026-01-01", Some(30.)),
            ],
            Some(&LoadSeed {
                method: METHOD_SESSION_RPE.into(),
                effective_date: "2026-01-01".into(),
                ctl: 30.,
                atl: 20.,
            }),
            "2026-01-02",
        );
        assert_eq!(series.rows.len(), 2);
        assert_eq!(series.rows[0].ctl, 30.);
        assert_eq!(series.rows[0].tsb, 10.);
        assert_eq!(series.rows[1].load, 40.);
        assert_eq!(series.rows[1].day_kind, DayKind::Full);
    }

    #[test]
    fn owner_seed_is_used_when_it_precedes_the_series() {
        let series = rebuild_daily_series(
            METHOD_HR_RESERVE_TRIMP,
            &[input("2026-01-01", Some(100.0))],
            Some(&LoadSeed {
                method: METHOD_HR_RESERVE_TRIMP.into(),
                effective_date: "2025-12-31".to_owned(),
                ctl: 50.0,
                atl: 20.0,
            }),
            "2026-01-01",
        );
        assert!(!series.seeded_from_zero);
        // The seed date itself starts the series and decays with no entry.
        assert_eq!(series.rows[0].local_date, "2025-12-31");
        assert!((series.rows[0].ctl - (50.0 + (0.0 - 50.0) / 42.0)).abs() < 1e-12);
        let row = &series.rows[1];
        assert_eq!(row.local_date, "2026-01-01");
        // TSB reads the seed-day state; CTL continues from the decayed seed.
        assert!((row.tsb - (series.rows[0].ctl - series.rows[0].atl)).abs() < 1e-12);
        assert!(
            (row.ctl - (series.rows[0].ctl + (100.0 - series.rows[0].ctl) / 42.0)).abs() < 1e-12
        );
    }

    #[test]
    fn rebuild_is_deterministic_regardless_of_input_order() {
        let inputs = [
            input("2026-01-03", Some(60.0)),
            input("2026-01-01", Some(100.0)),
            input("2026-01-02", Some(80.0)),
        ];
        let reversed: Vec<DailyLoadInput> = inputs.iter().rev().cloned().collect();
        let a = rebuild_daily_series(METHOD_HR_RESERVE_TRIMP, &inputs, None, "2026-01-10");
        let b = rebuild_daily_series(METHOD_HR_RESERVE_TRIMP, &reversed, None, "2026-01-10");
        assert_eq!(a, b);
    }
}
