use crate::{
    library::LibraryRuntime,
    planner::{CalendarActualActivity, PlanStatus, PlannerCalendar},
    storage::LibraryStorage,
};
use chrono::{Datelike, Days, NaiveDate};
use serde::Serialize;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SportWeek {
    sport: String,
    sessions: usize,
    metres: Option<f64>,
    seconds: Option<f64>,
    previous_sessions: usize,
    previous_metres: Option<f64>,
}
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
enum PlanOutcome {
    Linked,
    Skipped,
    CompletedWithoutLink,
    PossibleMatch,
    AlreadyAssigned,
    DueToday,
    Unrecorded,
}

fn plan_outcome(
    status: PlanStatus,
    linked: usize,
    day: &str,
    sport: &str,
    today: &str,
    records: &[&CalendarActualActivity],
) -> PlanOutcome {
    if linked > 0 {
        return PlanOutcome::Linked;
    }
    if status == PlanStatus::Skipped {
        return PlanOutcome::Skipped;
    }
    if status == PlanStatus::Completed {
        return PlanOutcome::CompletedWithoutLink;
    }
    let mut same_day = records
        .iter()
        .filter(|a| a.local_date == day && a.sport == sport)
        .peekable();
    if same_day.peek().is_some() {
        return if same_day.any(|a| a.linked_plan_id.is_none()) {
            PlanOutcome::PossibleMatch
        } else {
            PlanOutcome::AlreadyAssigned
        };
    }
    if day == today {
        PlanOutcome::DueToday
    } else {
        PlanOutcome::Unrecorded
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanCheck {
    outcome: PlanOutcome,
    id: String,
    date: String,
    sport: String,
    linked: usize,
    target_metres: Option<f64>,
    actual_metres: Option<f64>,
    target_seconds: Option<f64>,
    actual_seconds: Option<f64>,
}
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Review {
    start: String,
    end: String,
    active_days: Vec<bool>,
    sports: Vec<SportWeek>,
    plans: Vec<PlanCheck>,
    unlinked: usize,
    missing_effort: usize,
}
fn supported(s: &str) -> bool {
    matches!(s, "walking" | "running")
}
fn summarize(date: NaiveDate, calendar: PlannerCalendar) -> Result<Review, String> {
    let monday = date
        .checked_sub_days(Days::new(date.weekday().num_days_from_monday() as u64))
        .ok_or("Date outside range")?;
    let start = monday.to_string();
    let end = date.to_string();
    let last_end = date
        .checked_sub_days(Days::new(7))
        .ok_or("Date outside range")?
        .to_string();
    let records: Vec<&CalendarActualActivity> = calendar
        .actual_activities
        .iter()
        .filter(|a| supported(&a.sport) && a.local_date <= end)
        .collect();
    let active_days = (0..=date.weekday().num_days_from_monday())
        .map(|i| {
            let day = (monday + Days::new(i as u64)).to_string();
            records.iter().any(|a| a.local_date == day)
        })
        .collect();
    let sports = ["running", "walking"]
        .into_iter()
        .filter_map(|s| {
            let (week, previous): (Vec<&CalendarActualActivity>, Vec<&CalendarActualActivity>) =
                records
                    .iter()
                    .copied()
                    .filter(|a| a.sport == s && (a.local_date >= start || a.local_date <= last_end))
                    .partition(|a| a.local_date >= start);
            if week.is_empty() && previous.is_empty() {
                return None;
            }
            Some(SportWeek {
                sport: s.into(),
                sessions: week.len(),
                metres: week.iter().map(|a| a.distance_m).sum(),
                seconds: week.iter().map(|a| a.duration_seconds).sum(),
                previous_sessions: previous.len(),
                previous_metres: previous.iter().map(|a| a.distance_m).sum(),
            })
        })
        .collect();
    let unlinked = records
        .iter()
        .filter(|a| a.local_date >= start && a.linked_plan_id.is_none())
        .count();
    let missing_effort = records
        .iter()
        .filter(|a| a.local_date >= start && a.session_rpe.is_none())
        .count();
    let plans = calendar
        .plans
        .into_iter()
        .filter(|p| {
            p.local_date >= start
                && p.local_date <= end
                && supported(&p.sport)
                && p.status != PlanStatus::Cancelled
        })
        .map(|p| PlanCheck {
            outcome: plan_outcome(
                p.status,
                p.actuals.len(),
                &p.local_date,
                &p.sport,
                &end,
                &records,
            ),
            id: p.id,
            date: p.local_date,
            sport: p.sport,
            linked: p.actuals.len(),
            target_metres: p.target_distance_m,
            actual_metres: p
                .actual_distance_m
                .filter(|_| p.missing_distance_count == 0),
            target_seconds: p.target_duration_seconds,
            actual_seconds: p
                .actual_duration_seconds
                .filter(|_| p.missing_duration_count == 0),
        })
        .collect();
    Ok(Review {
        start,
        end,
        active_days,
        sports,
        plans,
        unlinked,
        missing_effort,
    })
}
fn review(storage: &LibraryStorage, on_date: &str) -> Result<Review, String> {
    let date = on_date.parse::<NaiveDate>().map_err(|e| e.to_string())?;
    let start = date
        .checked_sub_days(Days::new(
            7 + u64::from(date.weekday().num_days_from_monday()),
        ))
        .ok_or("Date outside range")?;
    summarize(
        date,
        storage
            .planner_calendar(&start.to_string(), &date.to_string())
            .map_err(|e| e.to_string())?,
    )
}
#[tauri::command]
pub async fn training_review(
    library: tauri::State<'_, LibraryRuntime>,
    on_date: String,
) -> Result<Review, String> {
    let storage = library.storage.clone();
    tauri::async_runtime::spawn_blocking(move || review(&storage, &on_date))
        .await
        .map_err(|e| e.to_string())?
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn distinguishes_no_evidence_from_skips_and_ambiguous_matches() {
        use PlanOutcome::*;
        let today = "2026-12-08";
        let day = "2026-12-07";
        let mut activity = CalendarActualActivity {
            activity_id: "a".into(),
            local_date: day.into(),
            sport: "running".into(),
            origin: "fit".into(),
            local_time: None,
            distance_m: None,
            duration_seconds: Some(600.),
            session_rpe: Some(0),
            note: None,
            linked_plan_id: None,
        };
        let outcome = |status, linked, date: &str, records: &[&CalendarActualActivity]| {
            plan_outcome(status, linked, date, "running", today, records)
        };
        assert!(matches!(
            outcome(PlanStatus::Planned, 0, day, &[]),
            Unrecorded
        ));
        assert!(matches!(
            outcome(PlanStatus::Planned, 0, today, &[&activity]),
            DueToday
        ));
        assert!(matches!(
            outcome(PlanStatus::Skipped, 0, day, &[&activity]),
            Skipped
        ));
        assert!(matches!(
            outcome(PlanStatus::Completed, 0, day, &[]),
            CompletedWithoutLink
        ));
        assert!(matches!(
            outcome(PlanStatus::Completed, 1, day, &[]),
            Linked
        ));
        assert!(matches!(
            outcome(PlanStatus::Planned, 0, day, &[&activity]),
            PossibleMatch
        ));
        activity.linked_plan_id = Some("different-plan".into());
        assert!(matches!(
            outcome(PlanStatus::Planned, 0, day, &[&activity]),
            AlreadyAssigned
        ));
        let calendar = PlannerCalendar {
            weeks: Default::default(),
            calendar_revision: 1,
            plans: vec![],
            templates: vec![],
            manual_activities: vec![],
            actual_activities: vec![activity],
        };
        let result = summarize(today.parse().unwrap(), calendar).unwrap();
        assert_eq!(result.missing_effort, 0);
        assert_eq!(result.unlinked, 0);
    }
    #[test]
    fn matching_weekdays_and_incomplete_totals() {
        let entry = |d: &str, s: &str, metres| CalendarActualActivity {
            activity_id: d.into(),
            local_date: d.into(),
            sport: s.into(),
            origin: "manual".into(),
            local_time: None,
            distance_m: metres,
            duration_seconds: Some(600.),
            session_rpe: None,
            note: None,
            linked_plan_id: None,
        };
        let calendar = PlannerCalendar {
            weeks: Default::default(),
            calendar_revision: 1,
            plans: vec![],
            templates: vec![],
            manual_activities: vec![],
            actual_activities: vec![
                entry("2026-12-01", "running", Some(500.)),
                entry("2026-12-04", "running", Some(600.)),
                entry("2026-12-07", "running", None),
                entry("2026-12-07", "walking", Some(150.)),
                entry("2026-12-08", "cycling", Some(1000.)),
            ],
        };
        let r = summarize("2026-12-08".parse().unwrap(), calendar).unwrap();
        assert_eq!(r.active_days, [true, false]);
        assert_eq!(r.unlinked, 2);
        assert_eq!(r.missing_effort, 2);
        assert_eq!(r.sports.len(), 2);
        assert_eq!(r.sports[0].previous_metres, Some(500.));
        assert_eq!(r.sports[0].metres, None);
        assert_eq!(r.sports[1].metres, Some(150.));
    }
}
