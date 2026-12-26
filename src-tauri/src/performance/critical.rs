//! Two-parameter distance/time fit for existing owner-identified maximal tests.
//! No passive windows, forecasts outside the test range or training decisions.
use super::{Trial, collect};
use crate::library::LibraryRuntime;
use serde::{Deserialize, Serialize};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Selection {
    protocol: String,
    maximal_and_comparable: bool,
    sources: Vec<String>,
    holdout: Option<String>,
}

#[derive(Serialize, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Issue {
    Conditions,
    Count,
    Stale,
    SameDay,
    Spread,
    Holdout,
    Unstable,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Diagnostic {
    trial: Trial,
    residual_m: f64,
    without_cs_mps: Option<f64>,
    without_d_prime_m: Option<f64>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Validation {
    trial: Trial,
    predicted_m: f64,
    error_m: f64,
    last_speed_prediction_m: f64,
    last_speed_error_m: f64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Estimate {
    method: &'static str,
    protocol: String,
    cs_mps: f64,
    d_prime_m: f64,
    speed_model_cs_mps: Option<f64>,
    residual_df: usize,
    diagnostics: Vec<Diagnostic>,
    validation: Option<Validation>,
}

fn line(pairs: impl Iterator<Item = (f64, f64)>) -> Result<(f64, f64), Issue> {
    let points: Vec<_> = pairs.collect();
    let n = points.len() as f64;
    let x = points.iter().map(|p| p.0).sum::<f64>() / n;
    let y = points.iter().map(|p| p.1).sum::<f64>() / n;
    let sum_xx = points.iter().map(|p| (p.0 - x).powi(2)).sum::<f64>();
    let sum_xy = points.iter().map(|p| (p.0 - x) * (p.1 - y)).sum::<f64>();
    let slope = sum_xy / sum_xx;
    let intercept = y - slope * x;
    if !slope.is_finite() || !intercept.is_finite() || slope <= 0. || intercept <= 0. {
        return Err(Issue::Unstable);
    }
    Ok((slope, intercept))
}

impl Selection {
    fn validate(&self) -> Result<(), Issue> {
        if !self.maximal_and_comparable
            || self.protocol.trim().is_empty()
            || self.protocol.chars().count() > 120
            || self.protocol.chars().any(char::is_control)
        {
            return Err(Issue::Conditions);
        }
        if !(3..=8).contains(&self.sources.len()) {
            return Err(Issue::Count);
        }
        Ok(())
    }
}

fn fit(eligible: &[Trial], input: Selection) -> Result<Estimate, Issue> {
    input.validate()?;
    let lookup = |id: &String| {
        eligible
            .iter()
            .find(|t| t.source_id == *id)
            .ok_or(Issue::Stale)
    };
    let mut trials = input
        .sources
        .iter()
        .map(lookup)
        .collect::<Result<Vec<_>, _>>()?;
    trials.sort_by(|a, b| a.local_date.cmp(&b.local_date));
    if trials
        .windows(2)
        .any(|p| p[0].local_date == p[1].local_date)
    {
        return Err(Issue::SameDay);
    }
    // Different local dates can still describe the same physical effort
    // when two recordings use different UTC offsets.
    trials.sort_by_key(|t| t.start_utc);
    if trials.windows(2).any(|p| p[0].end_utc > p[1].start_utc) {
        return Err(Issue::SameDay);
    }
    // Product screening rules for duration spread, not a test prescription.
    for band in [120.0..=240., 300.0..=600., 720.0..=1200.] {
        if !trials.iter().any(|t| band.contains(&t.seconds)) {
            return Err(Issue::Spread);
        }
    }
    let newest = trials.last().ok_or(Issue::Count)?;
    let held = input.holdout.as_ref().map(lookup).transpose()?;
    if let Some(check) = held
        && (check.start_utc < newest.end_utc
            || trials.iter().any(|t| check.local_date <= t.local_date)
            || trials.iter().all(|t| t.seconds < check.seconds)
            || trials.iter().all(|t| t.seconds > check.seconds))
    {
        return Err(Issue::Holdout);
    }
    let (cs, d_prime) = line(trials.iter().map(|t| (t.seconds, t.metres)))?;
    // The alternate fit minimises speed errors instead of distance errors.
    let alternate = line(
        trials
            .iter()
            .map(|t| (1. / t.seconds, t.metres / t.seconds)),
    )
    .ok()
    .map(|(_, speed)| speed);
    let predict = |t: &Trial| cs * t.seconds + d_prime;
    let mut diagnostics = Vec::new();
    for &trial in &trials {
        let residual = trial.metres - predict(trial);
        if cs >= trial.metres / trial.seconds || residual.abs() > 0.05 * trial.metres {
            return Err(Issue::Unstable);
        }
        let deletion = line(
            trials
                .iter()
                .filter(|t| t.source_id != trial.source_id)
                .map(|t| (t.seconds, t.metres)),
        )
        .ok();
        diagnostics.push(Diagnostic {
            trial: trial.clone(),
            residual_m: residual,
            without_cs_mps: deletion.map(|p| p.0),
            without_d_prime_m: deletion.map(|p| p.1),
        });
    }
    let validation = held.map(|trial| {
        let predicted_m = predict(trial);
        let last_speed_prediction_m = newest.metres / newest.seconds * trial.seconds;
        Validation {
            trial: trial.clone(),
            predicted_m,
            error_m: trial.metres - predicted_m,
            last_speed_prediction_m,
            last_speed_error_m: trial.metres - last_speed_prediction_m,
        }
    });
    Ok(Estimate {
        method: "running-distance-time/v1",
        protocol: input.protocol.trim().to_owned(),
        cs_mps: cs,
        d_prime_m: d_prime,
        speed_model_cs_mps: alternate,
        residual_df: trials.len() - 2,
        diagnostics,
        validation,
    })
}

#[tauri::command]
pub async fn critical_speed(
    library: tauri::State<'_, LibraryRuntime>,
    day: String,
    input: Selection,
) -> Result<Estimate, Issue> {
    input.validate()?;
    let storage = library.storage.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut selected = input.sources.clone();
        if let Some(id) = &input.holdout {
            selected.push(id.clone());
        }
        let report = collect(&storage, day, Some(&selected)).map_err(|_| Issue::Stale)?;
        fit(&report.trials, input)
    })
    .await
    .map_err(|_| Issue::Stale)?
}

#[cfg(test)]
mod tests {
    use super::*;
    fn cases() -> (Vec<Trial>, Selection) {
        let rows = [(180., 900.), (480., 2100.), (900., 3780.), (600., 2570.)]
            .into_iter()
            .enumerate()
            .map(|(i, (seconds, metres))| Trial {
                start_utc: i as i64 * 86_400,
                end_utc: i as i64 * 86_400 + seconds as i64,
                source_id: i.to_string(),
                activity_id: format!("run-{i}"),
                local_date: format!("2024-06-1{i}"),
                seconds,
                metres,
                assumed_timer: false,
            })
            .collect();
        let selection = Selection {
            protocol: "Track, dry".into(),
            maximal_and_comparable: true,
            sources: vec!["1".into(), "2".into(), "0".into()],
            holdout: Some("3".into()),
        };
        (rows, selection)
    }

    #[test]
    fn exact_fit_and_independent_later_result_are_distinct() {
        let (rows, selection) = cases();
        let fit = fit(&rows, selection).unwrap();
        assert_eq!(fit.residual_df, 1);
        assert!((fit.cs_mps - 4.).abs() < 1e-8);
        assert!((fit.d_prime_m - 180.).abs() < 1e-8);
        assert!((fit.speed_model_cs_mps.unwrap() - 4.).abs() < 1e-8);
        assert!(fit.diagnostics.iter().all(|p|p.residual_m.abs()<1e-8 && (p.without_cs_mps.unwrap()-4.).abs()<1e-8));
        let check = fit.validation.unwrap();
        assert!((check.error_m + 10.).abs() < 1e-8);
        assert!((check.last_speed_error_m - 50.).abs() < 1e-8);
    }

    #[test]
    fn rechecks_identity_independence_duration_and_attestation() {
        let (rows, mut s) = cases();
        s.maximal_and_comparable = false;
        assert_eq!(fit(&rows, s).err(), Some(Issue::Conditions));
        let (rows, mut s) = cases();
        s.sources.pop();
        assert_eq!(fit(&rows, s).err(), Some(Issue::Count));
        let (rows, mut s) = cases();
        s.sources[1] = "missing".into();
        assert_eq!(fit(&rows, s).err(), Some(Issue::Stale));
        let (rows, mut s) = cases();
        s.sources[1] = "0".into();
        assert_eq!(fit(&rows, s).err(), Some(Issue::SameDay));
        let (mut rows, s) = cases();
        rows[1].seconds = 225.;
        assert_eq!(fit(&rows, s).err(), Some(Issue::Spread));
        let (mut rows, s) = cases();
        rows[1].metres = 1000.;
        assert_eq!(fit(&rows, s).err(), Some(Issue::Unstable));
    }

    #[test]
    fn utc_overlap_excludes_copies_with_distinct_local_dates() {
        let (mut rows, s) = cases();
        rows[1].start_utc = rows[0].end_utc - 1;
        rows[1].end_utc = rows[1].start_utc + 480;
        assert_eq!(fit(&rows, s).err(), Some(Issue::SameDay));

        let (mut rows, s) = cases();
        rows[3].start_utc = rows[2].end_utc - 1;
        rows[3].end_utc = rows[3].start_utc + 600;
        assert_eq!(fit(&rows, s).err(), Some(Issue::Holdout));
    }

    #[test]
    fn most_recent_speed_uses_absolute_time_after_a_timezone_change() {
        let (mut rows, s) = cases();
        rows[1].start_utc = rows[2].end_utc;
        rows[1].end_utc = rows[1].start_utc + 480;
        let check = fit(&rows, s).unwrap().validation.unwrap();
        // Last recorded trial is 2100 m in 480 s despite its earlier local date.
        assert!((check.last_speed_prediction_m - 2625.).abs() < 1e-8);
    }

    #[test]
    fn cannot_score_a_fitted_earlier_or_extrapolated_holdout() {
        let (rows, mut s) = cases();
        s.holdout = Some("2".into());
        assert_eq!(fit(&rows, s).err(), Some(Issue::Holdout));
        let (mut rows, s) = cases();
        rows[3].seconds = 950.;
        assert_eq!(fit(&rows, s).err(), Some(Issue::Holdout));
        let (mut rows, s) = cases();
        rows[3].local_date = "2024-06-01".into();
        assert_eq!(fit(&rows, s).err(), Some(Issue::Holdout));
        let (rows, mut s) = cases();
        s.holdout = None;
        assert!(fit(&rows, s).unwrap().validation.is_none());
    }
}
