//! Compare only confirmed work intervals from equivalent linked prescriptions.
mod paired;
use super::{Execution, pace, reviews::VERSION, saved_execution};
use crate::{
    library::LibraryRuntime,
    planner::StepRole,
    storage::{LibraryStorage, StorageError},
};
use rusqlite::params;
use serde::Serialize;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct History {
    current: Summary,
    earlier: Vec<Summary>,
    similar: Vec<Summary>,
    spread: Option<Spread>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct Summary {
    activity_id: String,
    local_date: String,
    phone_gps: bool,
    matched_work: usize,
    total_work: usize,
    pace_seconds_per_km: Option<f64>,
    first_pace: Option<f64>,
    last_pace: Option<f64>,
    session_rpe: Option<i64>,
    comparison: Option<paired::Comparison>,
}

fn summary(activity_id: String, local_date: String, review: &Execution) -> Summary {
    let mut matched_work = 0;
    let mut total_work = 0;
    let mut first_pace = None;
    let mut last_pace = None;
    let mut totals = Some((0., 0.));
    for (step, assignment) in review.steps.iter().zip(&review.assignments) {
        if step.role != StepRole::Work {
            continue;
        }
        let interval = assignment.interval.map(|i| &review.intervals[i]);
        matched_work += usize::from(interval.is_some());
        let measurements = interval
            .and_then(|i| i.timer_seconds.zip(i.distance_m))
            .filter(|&(seconds, metres)| seconds > 0. && metres > 0.);
        // A missing endpoint must stay missing, even if its neighbour was matched.
        last_pace = measurements.and_then(|(s, m)| pace(Some(s), Some(m)));
        if total_work == 0 {
            first_pace = last_pace;
        }
        total_work += 1;
        // A partial recording cannot yield a mean over all prescribed work.
        totals = totals
            .zip(measurements)
            .map(|((s, m), (t, d))| (s + t, m + d));
    }
    Summary {
        activity_id,
        local_date,
        phone_gps: review.phone_gps,
        matched_work,
        total_work,
        pace_seconds_per_km: totals.and_then(|(s, m)| pace(Some(s), Some(m))),
        first_pace,
        last_pace,
        session_rpe: None,
        comparison: None,
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct Spread {
    count: usize,
    low: f64,
    high: f64,
    median: f64,
}

fn spread(paces: impl Iterator<Item = f64>) -> Option<Spread> {
    let mut values: Vec<_> = paces.collect();
    let count = values.len();
    if count < 3 {
        return None;
    }
    values.sort_by(f64::total_cmp);
    Some(Spread {
        count,
        low: values[0],
        high: values[count - 1],
        median: (values[(count - 1) / 2] + values[count / 2]) * 0.5,
    })
}

fn load_history(
    storage: &LibraryStorage,
    activity_id: &str,
    expected: Option<&str>,
) -> Result<Option<History>, StorageError> {
    let mut db = storage.connection()?;
    let tx = db.transaction()?;
    let Some(review) = saved_execution(&tx, activity_id)? else {
        return Ok(None);
    };
    if expected.is_some_and(|r| r != review.revision) {
        return Ok(None);
    }
    let (key, sport, start, date, rpe): (String, String, i64, String, Option<i64>) = tx.query_row(
        "SELECT x.structure_key,x.sport,s.start_time_utc,s.local_date,a.session_rpe
         FROM execution_prescriptions x JOIN activities a ON a.id=x.activity_id
         JOIN source_sessions s ON s.id=a.selected_source_session_id
         WHERE x.plan_id=?1 AND x.activity_id=?2",
        params![review.plan_id, activity_id],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
    )?;
    let mut current = summary(activity_id.into(), date, &review);
    current.session_rpe = rpe;
    if current.total_work == 0 {
        return Ok(None);
    }
    let mut earlier = Vec::new();
    let mut similar = Vec::new();
    // Bound the less-specific search independently. Never displace an exact
    // comparison with a more recent workout having different recoveries.
    for exact in [true, false] {
        let mut stmt = tx.prepare(
            "SELECT a.id,s.local_date,a.session_rpe
             FROM execution_prescriptions x
             JOIN plan_actual_links l ON l.plan_id=x.plan_id AND l.activity_id=x.activity_id
             JOIN activities a ON a.id=x.activity_id
             JOIN source_sessions s ON s.id=a.selected_source_session_id
             JOIN execution_reviews r ON r.plan_id=x.plan_id AND r.activity_id=x.activity_id
               AND r.source_session_id=s.id AND r.method=?1
             WHERE (x.structure_key=?2)=?5 AND x.sport=?3 AND s.start_time_utc<?4
             ORDER BY s.start_time_utc DESC,a.id LIMIT ?6",
        )?;
        let limit = if exact { -1 } else { 30 };
        let mut rows = stmt.query(params![VERSION, key, sport, start, exact, limit])?;
        while let Some(row) = rows.next()? {
            let id: String = row.get(0)?;
            let Some(saved) = saved_execution(&tx, &id)? else {
                continue;
            };
            if !paired::same_work(&review, &saved) {
                continue;
            }
            let mut item = summary(id, row.get(1)?, &saved);
            item.session_rpe = row.get(2)?;
            item.comparison = Some(paired::compare(&review, &saved));
            if exact {
                earlier.push(item);
                if earlier.len() == 5 {
                    break;
                }
            } else {
                similar.push(item);
                if similar.len() == 3 {
                    break;
                }
            }
        }
    }
    tx.commit()?;
    let spread = spread(earlier.iter().filter_map(|s| s.pace_seconds_per_km));
    Ok(Some(History {
        current,
        earlier,
        similar,
        spread,
    }))
}

#[tauri::command]
pub async fn workout_execution_history(
    activity_id: String,
    expected_revision: String,
    library: tauri::State<'_, LibraryRuntime>,
) -> Result<Option<History>, String> {
    let storage = library.storage.clone();
    tauri::async_runtime::spawn_blocking(move || {
        load_history(&storage, &activity_id, Some(&expected_revision))
    })
    .await
    .map_err(|e| e.to_string())?
    .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::super::reviews::{
        review, save,
        tests::{linked, plan},
    };
    use super::*;
    use crate::{
        import::service::FitImportService,
        planner::{NewPlan, PlanStatus, PlanUpdate, StepIntensityKind},
    };

    fn history(storage: &LibraryStorage, id: &str) -> Result<Option<History>, StorageError> {
        load_history(storage, id, None)
    }

    fn confirm(storage: &LibraryStorage, id: &str, skip: Option<usize>) -> Execution {
        let original = review(&storage.connection().unwrap(), id).unwrap().unwrap();
        let matches = (0..8).map(|i| (Some(i) != skip).then_some(i)).collect();
        save(storage, id, &original.revision, matches).unwrap()
    }

    fn link_later_session(storage: &LibraryStorage, workout: &NewPlan) -> String {
        // Both fixtures start at the same instant. Move the already reviewed
        // session to the prior day so importing the second is not a duplicate.
        storage
            .connection()
            .unwrap()
            .execute_batch(
                "UPDATE source_sessions SET start_time_utc=start_time_utc-86400,
             end_time_utc=end_time_utc-86400,local_date='2026-09-17';",
            )
            .unwrap();
        let id = FitImportService::new(storage.clone())
            .import_bytes(
                "manual.fit",
                include_bytes!("../../tests/fixtures/synthetic-intervals.fit"),
            )
            .unwrap()
            .activity_ids
            .remove(0);
        let created = storage
            .create_plan(
                workout,
                storage.calendar_revision().unwrap(),
                "create-manual",
            )
            .unwrap();
        storage
            .link_plan_actual(
                &created.plan.id,
                &id,
                1,
                created.calendar_revision,
                "link-manual",
            )
            .unwrap();
        id
    }

    #[test]
    fn history_uses_linked_targets_and_only_earlier_eligible_reviews() {
        let (_dir, storage, first) = linked();
        assert!(history(&storage, "missing").unwrap().is_none());
        assert!(history(&storage, &first).unwrap().is_none());
        let saved = confirm(&storage, &first, Some(1));
        storage
            .update_plan(
                &saved.plan_id,
                &PlanUpdate {
                    plan: plan(800.),
                    status: PlanStatus::Completed,
                },
                2,
                2,
                "edit-series",
            )
            .unwrap();
        let second = link_later_session(&storage, &plan(400.));
        assert!(history(&storage, &second).unwrap().is_none());
        confirm(&storage, &second, None);
        let result = history(&storage, &second).unwrap().unwrap();
        assert_eq!(result.current.activity_id, second);
        assert_eq!(result.current.matched_work, 3);
        assert_eq!(result.current.pace_seconds_per_km, Some(250.));
        assert_eq!(result.earlier.len(), 1);
        let past = &result.earlier[0];
        assert_eq!(past.activity_id, first);
        assert_eq!(past.local_date, "2026-09-17");
        assert_eq!((past.matched_work, past.total_work), (2, 3));
        assert_eq!(past.pace_seconds_per_km, None);
        assert_eq!(past.first_pace, None);
        assert_eq!(past.last_pace, Some(250.));
        let compared = past.comparison.as_ref().unwrap();
        assert_eq!(compared.pairs.len(), 2);
        assert_eq!(compared.pairs[0].number, 2);
        assert_eq!(compared.current_pace, Some(250.));
        assert_eq!(compared.earlier_pace, Some(250.));
        assert!(
            history(&storage, &first)
                .unwrap()
                .unwrap()
                .earlier
                .is_empty()
        );
        storage.remove_activity(&first).unwrap();
        assert!(history(&storage, &first).unwrap().is_none());
        assert!(
            history(&storage, &second)
                .unwrap()
                .unwrap()
                .earlier
                .is_empty()
        );
    }

    #[test]
    fn changed_intensity_excludes_an_otherwise_identical_workout() {
        let (_dir, storage, first) = linked();
        confirm(&storage, &first, None);
        let mut workout = plan(400.);
        let step = &mut workout.blocks[1].steps[0];
        step.intensity_kind = Some(StepIntensityKind::Pace);
        step.intensity_low = Some(245.);
        step.intensity_high = Some(255.);
        let second = link_later_session(&storage, &workout);
        confirm(&storage, &second, None);
        let result = history(&storage, &second).unwrap().unwrap();
        assert!(result.earlier.is_empty() && result.similar.is_empty());
    }

    #[test]
    fn different_recovery_is_a_separate_comparison_and_never_part_of_the_spread() {
        let (_dir, storage, first) = linked();
        confirm(&storage, &first, None);
        let mut workout = plan(400.);
        workout.blocks[1].steps[1].target_value = 55.;
        let second = link_later_session(&storage, &workout);
        confirm(&storage, &second, None);
        assert!(
            load_history(&storage, &second, Some("stale"))
                .unwrap()
                .is_none()
        );
        let result = history(&storage, &second).unwrap().unwrap();
        assert!(result.earlier.is_empty());
        assert_eq!(result.similar.len(), 1);
        assert_eq!(result.similar[0].activity_id, first);
        assert!(result.spread.is_none());
        assert!(spread([260., 240.].into_iter()).is_none());
        let range = spread([240., 300., 250., 260.].into_iter()).unwrap();
        assert_eq!(
            (range.count, range.low, range.median, range.high),
            (4, 240., 255., 300.)
        );
    }

    #[test]
    fn mean_pace_weights_distance_and_requires_complete_measurements() {
        let (_dir, storage, id) = linked();
        let mut saved = confirm(&storage, &id, None);
        saved.intervals[1].distance_m = Some(200.);
        saved.intervals[5].distance_m = Some(600.);
        let complete = summary(id.clone(), "2026-09-18".into(), &saved);
        assert_eq!(complete.first_pace, Some(500.));
        assert_eq!(complete.last_pace, Some(100_000. / 600.));
        assert_eq!(complete.pace_seconds_per_km, Some(250.));
        saved.intervals[5].timer_seconds = None;
        let partial = summary(id, "2026-09-18".into(), &saved);
        assert_eq!(partial.matched_work, 3);
        assert_eq!(partial.first_pace, Some(500.));
        assert_eq!(partial.last_pace, None);
        assert_eq!(partial.pace_seconds_per_km, None);
    }
}
