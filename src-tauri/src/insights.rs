use crate::{
    library::LibraryRuntime,
    planner::{CalendarActualActivity, load_calendar_actuals},
    storage::{ActivityLap, ActivityListItem, LibraryStorage, StorageError},
};
use chrono::{Days, NaiveDate};
use serde::Serialize;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Comparison {
    id: String,
    date: String,
    pace: f64,
    metres: f64,
}
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Split {
    ordinal: usize,
    metres: f64,
    pace: f64,
}
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Week {
    pub(crate) start: String,
    pub(crate) sessions: usize,
    pub(crate) rated: usize,
    pub(crate) duration: Option<f64>,
    pub(crate) load: Option<f64>,
}

/// Seven days ending on the requested date against the preceding twelve windows.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Baseline {
    pub(crate) weeks: Vec<Week>,
    pub(crate) typical_time: Option<f64>,
    pub(crate) typical_load: Option<f64>,
    pub(crate) time_weeks: usize,
    pub(crate) load_weeks: usize,
}

pub(crate) fn journal(
    storage: &LibraryStorage,
    end: NaiveDate,
) -> Result<Vec<CalendarActualActivity>, StorageError> {
    let first = end
        .checked_sub_days(Days::new(90))
        .ok_or_else(|| StorageError::new("Invalid date"))?;
    let connection = storage.connection()?;
    load_calendar_actuals(&connection, &first.to_string(), &end.to_string())
}

pub(crate) fn history(
    rows: &[CalendarActualActivity],
    sport: &str,
    end: NaiveDate,
) -> Result<Baseline, String> {
    let first = end
        .checked_sub_days(Days::new(90))
        .ok_or("Date outside range")?;
    let mut weeks: Vec<_> = (0..13)
        .map(|w| Week {
            start: (first + Days::new(w * 7)).to_string(),
            sessions: 0,
            rated: 0,
            duration: Some(0.),
            load: Some(0.),
        })
        .collect();
    let last = end.to_string();
    for a in rows {
        if a.sport != sport || a.local_date > last {
            continue;
        }
        let index = weeks.partition_point(|w| w.start <= a.local_date);
        if index == 0 {
            continue;
        }
        let w = &mut weeks[index - 1];
        w.sessions += 1;
        let seconds = a.duration_seconds.filter(|v| v.is_finite() && *v > 0.);
        w.duration = w.duration.zip(seconds).map(|(d, s)| d + s);
        let scored = seconds.zip(a.session_rpe);
        w.rated += usize::from(scored.is_some());
        w.load = w
            .load
            .zip(scored)
            .map(|(load, (s, r))| load + s * r as f64 / 60.);
    }
    let prior = weeks[..12].iter().filter(|w| w.sessions > 0);
    let mut time: Vec<_> = prior.clone().filter_map(|w| w.duration).collect();
    let mut load: Vec<_> = prior.filter_map(|w| w.load).collect();
    Ok(Baseline {
        typical_time: median(&mut time),
        typical_load: median(&mut load),
        time_weeks: time.len(),
        load_weeks: load.len(),
        weeks,
    })
}

fn alternations(laps: &[Split]) -> Vec<usize> {
    let mut hits: Vec<usize> = vec![];
    for pair in laps.windows(4) {
        let [a, b, c, d] = pair else { continue };
        if a.ordinal + 1 == b.ordinal
            && b.ordinal + 1 == c.ordinal
            && c.ordinal + 1 == d.ordinal
            && pair.iter().all(|l| l.metres >= 50.)
            && a.pace.max(c.pace) * 1.15 <= b.pace.min(d.pace)
            && a.metres.max(c.metres) <= a.metres.min(c.metres) * 1.25
        {
            if hits.last() != Some(&a.ordinal) {
                hits.push(a.ordinal)
            }
            hits.push(c.ordinal)
        }
    }
    hits
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Insights {
    #[serde(flatten)]
    history: Baseline,
    intervals: Vec<usize>,
    pace_change: Option<f64>,
    terrain: Vec<String>,
    terrain_median: Option<f64>,
    sport: String,
    days: Vec<(String, usize)>,
    active: usize,
    prior_active: usize,
    distance: Option<f64>,
    prior_distance: Option<f64>,
    subject: Option<Comparison>,
    baseline: Option<f64>,
    evidence: Vec<Comparison>,
    splits: Vec<Split>,
}
fn pace(m: Option<f64>, s: Option<f64>) -> Option<f64> {
    let (m, s) = (m?, s?);
    let p = s * 1000. / m;
    (m > 0. && s > 0. && p.is_finite()).then_some(p)
}
fn compare(a: &ActivityListItem) -> Option<Comparison> {
    Some(Comparison {
        id: a.id.clone(),
        date: a.local_date.clone(),
        pace: pace(a.distance_m, a.timer_seconds)?,
        metres: a.distance_m?,
    })
}
fn median(values: &mut [f64]) -> Option<f64> {
    if values.len() < 3 {
        return None;
    }
    values.sort_by(f64::total_cmp);
    let half = values.len() / 2;
    Some(if values.len().is_multiple_of(2) {
        values[half - 1].midpoint(values[half])
    } else {
        values[half]
    })
}
fn analyze(
    data: &[ActivityListItem],
    journal: &[CalendarActualActivity],
    laps: &[ActivityLap],
    sport: &str,
    date: NaiveDate,
    id: Option<&str>,
) -> Result<Insights, String> {
    if !matches!(sport, "running" | "walking") {
        return Err("Unsupported sport".into());
    }
    let start = date
        .checked_sub_days(Days::new(55))
        .ok_or("Date outside range")?;
    let end = date.to_string();
    let rows: Vec<_> = data
        .iter()
        .filter(|a| a.sport == sport && a.local_date <= end && a.duplicate_status == "clear")
        .collect();
    let mut days: Vec<_> = (0..56)
        .map(|d| ((start + Days::new(d)).to_string(), 0usize))
        .collect();
    let actuals: Vec<_> = journal
        .iter()
        .filter(|a| a.sport == sport && a.local_date <= end)
        .collect();
    for a in &actuals {
        if let Ok(i) = days.binary_search_by(|(day, _)| day.cmp(&a.local_date)) {
            days[i].1 += 1
        }
    }
    let active = days[28..].iter().filter(|(_, count)| *count > 0).count();
    let prior_active = days[..28].iter().filter(|(_, count)| *count > 0).count();
    let total = |recent: bool| -> Option<f64> {
        actuals
            .iter()
            .filter(|a| a.local_date >= days[0].0 && (a.local_date >= days[28].0) == recent)
            .map(|a| a.distance_m)
            .sum()
    };
    let (distance, prior_distance) = (total(true), total(false));
    let subject_row = rows.iter().copied().find(|a| {
        id.map_or_else(
            || a.local_date >= days[28].0 && compare(a).is_some(),
            |key| key == a.id,
        )
    });
    let subject = subject_row.and_then(compare);
    let evidence = if let (Some(row), Some(s)) = (subject_row, subject.as_ref()) {
        rows.iter()
            .filter(|a| a.start_time_utc < row.start_time_utc)
            .filter_map(|a| compare(a))
            .filter(|other| (other.metres - s.metres).abs() <= s.metres * 0.1)
            .take(10)
            .collect::<Vec<_>>()
    } else {
        vec![]
    };
    let baseline = median(&mut evidence.iter().map(|a| a.pace).collect::<Vec<_>>());
    let splits: Vec<_> = laps
        .iter()
        .filter_map(|l| {
            Some(Split {
                ordinal: l.ordinal,
                metres: l.distance_m?,
                pace: pace(l.distance_m, l.timer_seconds)?,
            })
        })
        .collect();
    let intervals = alternations(&splits);
    let pace_change = if splits.len() >= 2 && splits.len() == laps.len() {
        let side = |slice: &[Split]| {
            let metres = slice.iter().map(|l| l.metres).sum::<f64>();
            slice.iter().map(|l| l.pace * l.metres).sum::<f64>() / metres
        };
        let n = splits.len() / 2;
        Some(side(&splits[splits.len() - n..]) - side(&splits[..n]))
    } else {
        None
    };
    Ok(Insights {
        history: history(journal, sport, date)?,
        intervals,
        pace_change,
        terrain: vec![],
        terrain_median: None,
        sport: sport.into(),
        days,
        active,
        prior_active,
        distance,
        prior_distance,
        subject,
        baseline,
        evidence,
        splits,
    })
}
impl Insights {
    fn terrain_matches(
        &mut self,
        mut ascent: impl FnMut(&str) -> Result<Option<f64>, String>,
    ) -> Result<(), String> {
        let Some(row) = &self.subject else {
            return Ok(());
        };
        let grade = |a: &Comparison, v: f64| 1000. * v / a.metres;
        let Some(h) = ascent(&row.id)?.filter(|h| *h >= 0.) else {
            return Ok(());
        };
        let goal = grade(row, h);
        let mut paces = vec![];
        for e in &self.evidence {
            if let Some(value) = ascent(&e.id)?
                && value >= 0.
                && (grade(e, value) - goal).abs() <= 5.
            {
                self.terrain.push(e.id.clone());
                paces.push(e.pace);
            }
        }
        self.terrain_median = median(&mut paces);
        Ok(())
    }
}
#[tauri::command]
pub async fn training_insights(
    library: tauri::State<'_, LibraryRuntime>,
    sport: String,
    day: String,
    activity_id: Option<String>,
) -> Result<Insights, String> {
    let storage = library.storage.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let data = storage.list_activities().map_err(|e| e.to_string())?;
        let laps = if let Some(id) = &activity_id {
            storage
                .activity_detail(id)
                .map_err(|e| e.to_string())?
                .ok_or("Workout unavailable")?
                .laps
        } else {
            vec![]
        };
        let date = day.parse().map_err(|_| "Invalid date")?;
        let actuals = journal(&storage, date).map_err(|e| e.to_string())?;
        let mut report = analyze(&data, &actuals, &laps, &sport, date, activity_id.as_deref())?;
        let conn = storage.connection().map_err(|e| e.to_string())?;
        let mut query = conn
            .prepare(
                "SELECT s.total_ascent_m FROM activities a JOIN source_sessions s
             ON s.id=a.selected_source_session_id WHERE a.id=?1",
            )
            .map_err(|e| e.to_string())?;
        report.terrain_matches(|id| {
            query
                .query_row([id], |r| r.get(0))
                .map_err(|e| e.to_string())
        })?;
        Ok(report)
    })
    .await
    .map_err(|e| e.to_string())?
}
#[cfg(test)]
mod tests {
    use super::*;
    use proptest::prelude::*;

    proptest! {
        #![proptest_config(ProptestConfig {
            cases: 64,
            rng_seed: proptest::test_runner::RngSeed::Fixed(20260918),
            ..ProptestConfig::default()
        })]

        #[test]
        fn journal_weeks_match_independent_day_offsets(
            entries in prop::collection::vec(
                (-2i64..=93, any::<bool>(), prop::option::of(0u32..=180), prop::option::of(0i64..=10)),
                0..64
            )
        ) {
            let end = NaiveDate::from_ymd_opt(2028, 3, 1).unwrap();
            let rows = entries.iter().enumerate().map(|(i, &(age, run, minutes, rpe))| CalendarActualActivity {
                activity_id: i.to_string(),
                local_date: (end - chrono::Duration::days(age)).to_string(),
                sport: if run { "running" } else { "walking" }.into(),
                origin: "manual".into(),
                duration_seconds: minutes.map(|m| f64::from(m) * 60.),
                session_rpe: rpe,
                local_time: None, distance_m: None, note: None, linked_plan_id: None,
            }).collect::<Vec<_>>();
            let baseline = history(&rows, "running", end).unwrap();
            prop_assert_eq!(baseline.weeks.len(), 13);
            let mut active = 0;
            let mut complete = 0;
            for (i, week) in baseline.weeks.iter().rev().enumerate() {
                let first = 7 * i as i64;
                let group: Vec<_> = entries.iter().filter(|(age, run, ..)| *run && (first..first+7).contains(age)).collect();
                let duration: Option<u32> = group.iter().map(|r| r.2.filter(|m| *m != 0)).sum();
                let load: Option<i64> = group.iter().map(|r| Some(i64::from(r.2.filter(|m| *m != 0)?) * r.3?)).sum();
                let rated = group.iter().filter(|r| r.2.unwrap_or_default() > 0 && r.3.is_some()).count();
                prop_assert_eq!(week.sessions, group.len());
                prop_assert_eq!(week.rated, rated);
                prop_assert_eq!(week.duration, duration.map(|m| f64::from(m) * 60.));
                prop_assert_eq!(week.load, load.map(|v| v as f64));
                if i > 0 && !group.is_empty() {
                    active += usize::from(duration.is_some());
                    complete += usize::from(load.is_some());
                }
            }
            prop_assert_eq!(baseline.time_weeks, active);
            prop_assert_eq!(baseline.load_weeks, complete);
            prop_assert_eq!(baseline.typical_time.is_some(), active >= 3);
            prop_assert_eq!(baseline.typical_load.is_some(), complete >= 3);
        }
    }

    #[test]
    fn repeated_pace_changes_require_consecutive_valid_laps() {
        let mut laps = vec![300., 410., 310., 425., 300., 430.]
            .into_iter()
            .enumerate()
            .map(|(ordinal, pace)| Split {
                ordinal,
                metres: 400.,
                pace,
            })
            .collect::<Vec<_>>();
        assert_eq!(alternations(&laps), vec![0, 2, 4]);
        laps[2].ordinal = 9;
        assert!(alternations(&laps).is_empty());
    }
    #[test]
    fn no_zero_time_or_small_sample_baselines() {
        assert_eq!(pace(None, Some(12.)), None);
        assert_eq!(pace(Some(0.), Some(0.)), None);
        assert_eq!(median(&mut [3., 2.]), None);
        assert_eq!(median(&mut [2., 4., 8., 3.]), Some(3.5));
    }
    #[test]
    fn evidence_is_earlier_same_sport_and_nearby_distance() {
        let make = |i: i64, s: &str, d: f64| ActivityListItem {
            id: i.to_string(),
            local_date: "2026-03-01".into(),
            row_revision: 1,
            start_time_utc: i,
            sport: s.into(),
            sub_sport: None,
            distance_m: Some(d),
            timer_seconds: Some(300. + i as f64),
            elapsed_seconds: None,
            moving_seconds: None,
            lap_count: 0,
            duplicate_status: "clear".into(),
            session_rpe: None,
            note: None,
        };
        let mut rows = (1..7)
            .rev()
            .map(|i| make(i, "running", 1000.))
            .collect::<Vec<_>>();
        rows.push(make(-1, "walking", 1000.));
        rows.push(make(-2, "running", 1500.));
        rows[4].duplicate_status = "needs_review".into();
        let actual = |a: &ActivityListItem| CalendarActualActivity {
            activity_id: a.id.clone(),
            sport: a.sport.clone(),
            local_date: a.local_date.clone(),
            duration_seconds: a.timer_seconds,
            distance_m: a.distance_m,
            session_rpe: a.session_rpe,
            local_time: None,
            linked_plan_id: None,
            origin: "fit".into(),
            note: None,
        };
        let mut journal = rows
            .iter()
            .filter(|a| a.duplicate_status == "clear")
            .map(actual)
            .collect::<Vec<_>>();
        let mut r = analyze(
            &rows,
            &journal,
            &[],
            "running",
            "2026-03-01".parse().unwrap(),
            Some("5"),
        )
        .unwrap();
        assert_eq!(r.history.weeks[12].sessions, 6);
        assert_eq!(r.history.weeks[12].load, None);
        assert_eq!(r.history.typical_load, None);
        r.terrain_matches(|id| Ok(Some(if id == "1" { 40. } else { 10. })))
            .unwrap();
        assert!(r.terrain_median.is_none());
        assert_eq!(r.terrain.len(), 2);
        let mut scored = vec![];
        for i in 0..4 {
            let mut a = make(i, "running", 1000.);
            a.session_rpe = Some(6);
            a.local_date = (NaiveDate::from_ymd_opt(2026, 3, 1).unwrap() - Days::new(7 * i as u64))
                .to_string();
            scored.push(a);
        }
        let hist = history(
            &scored.iter().map(actual).collect::<Vec<_>>(),
            "running",
            "2026-03-01".parse().unwrap(),
        )
        .unwrap();
        assert_eq!(hist.typical_time, Some(302.));
        assert_eq!(hist.typical_load, Some(30.2));
        assert_eq!(r.baseline, Some(303.));
        assert_eq!(r.evidence.len(), 3);
        assert_eq!(r.active, 1);
        assert_eq!(r.prior_active, 0);

        let mut manual = actual(&make(10, "running", 1000.));
        manual.origin = "manual".into();
        manual.local_date = "2026-02-28".into();
        manual.distance_m = None;
        journal.push(manual);
        let mixed = analyze(
            &rows,
            &journal,
            &[],
            "running",
            "2026-03-01".parse().unwrap(),
            Some("5"),
        )
        .unwrap();
        assert_eq!(mixed.active, 2);
        assert_eq!(mixed.distance, None);
        assert_eq!(mixed.history.weeks[12].sessions, 7);
        assert_eq!(mixed.baseline, r.baseline);
    }
}
