use super::{CalendarActualActivity, Plan, PlanStatus, StorageError, validate_date};
use chrono::{Datelike, Days};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

#[derive(Clone, Debug, Default, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WeekVolume {
    planned: usize,
    recorded: usize,
    planned_seconds: Option<f64>,
    recorded_seconds: Option<f64>,
    planned_metres: Option<f64>,
    recorded_metres: Option<f64>,
}

fn monday(day: &str) -> Result<String, StorageError> {
    let date = validate_date(day)?;
    date.checked_sub_days(Days::new(u64::from(date.weekday().num_days_from_monday())))
        .map(|d| d.to_string())
        .ok_or_else(|| StorageError::new("invalid calendar week"))
}

fn total(count: usize, sum: Option<f64>, value: Option<f64>) -> Option<f64> {
    if count == 0 {
        value
    } else {
        Some(sum? + value?)
    }
}

/// Separate targets from the activity ledger. A linked workout belongs to its
/// recording week even when the target was on the other side of a Sunday.
pub(super) fn by_week(
    plans: &[Plan],
    actuals: &[CalendarActualActivity],
) -> Result<BTreeMap<String, WeekVolume>, StorageError> {
    let mut weeks = BTreeMap::<String, WeekVolume>::new();
    for p in plans
        .iter()
        .filter(|p| matches!(p.status, PlanStatus::Planned | PlanStatus::Completed))
    {
        let w = weeks.entry(monday(&p.local_date)?).or_default();
        w.planned_seconds = total(w.planned, w.planned_seconds, p.target_duration_seconds);
        w.planned_metres = total(w.planned, w.planned_metres, p.target_distance_m);
        w.planned += 1;
    }
    for a in actuals {
        let w = weeks.entry(monday(&a.local_date)?).or_default();
        w.recorded_seconds = total(w.recorded, w.recorded_seconds, a.duration_seconds);
        w.recorded_metres = total(w.recorded, w.recorded_metres, a.distance_m);
        w.recorded += 1;
    }
    Ok(weeks)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn uses_recording_day_and_keeps_incomplete_totals_unknown() {
        let activity = |day: &str, distance_m| CalendarActualActivity {
            activity_id: day.into(),
            local_date: day.into(),
            origin: "fit".into(),
            sport: "running".into(),
            local_time: None,
            session_rpe: None,
            note: None,
            linked_plan_id: Some("plan".into()),
            distance_m,
            duration_seconds: Some(600.0),
        };
        let weeks = by_week(
            &[],
            &[
                activity("2026-12-31", Some(500.)),
                activity("2027-01-01", None),
                activity("2027-01-03", Some(200.)),
                activity("2027-01-04", Some(0.)),
            ],
        )
        .unwrap();
        let w = &weeks["2026-12-28"];
        assert_eq!(w.recorded, 3);
        assert_eq!(w.recorded_seconds, Some(1800.));
        assert_eq!(w.recorded_metres, None);
        assert_eq!(weeks["2027-01-04"].recorded_metres, Some(0.));
    }
}
