use crate::{
    library::LibraryRuntime,
    storage::{ActivityLap, ActivityListItem},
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
pub struct Insights {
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
    for a in &rows {
        if let Ok(i) = days.binary_search_by(|(day, _)| day.cmp(&a.local_date)) {
            days[i].1 += 1
        }
    }
    let active = days[28..].iter().filter(|(_, count)| *count > 0).count();
    let prior_active = days[..28].iter().filter(|(_, count)| *count > 0).count();
    let total = |recent: bool| -> Option<f64> {
        rows.iter()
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
    let splits = laps
        .iter()
        .filter_map(|l| {
            Some(Split {
                ordinal: l.ordinal,
                metres: l.distance_m?,
                pace: pace(l.distance_m, l.timer_seconds)?,
            })
        })
        .collect();
    Ok(Insights {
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
        analyze(
            &data,
            &laps,
            &sport,
            day.parse().map_err(|_| "Invalid date")?,
            activity_id.as_deref(),
        )
    })
    .await
    .map_err(|e| e.to_string())?
}
#[cfg(test)]
mod tests {
    use super::*;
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
        let r = analyze(
            &rows,
            &[],
            "running",
            "2026-03-01".parse().unwrap(),
            Some("5"),
        )
        .unwrap();
        assert_eq!(r.baseline, Some(303.));
        assert_eq!(r.evidence.len(), 3);
        assert_eq!(r.active, 1);
        assert_eq!(r.prior_active, 0);
    }
}
