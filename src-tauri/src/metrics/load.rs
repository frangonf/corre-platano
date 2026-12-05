use crate::metrics::{
    CADENCE_METHOD, CADENCE_VERSION, HR_RESERVE_TRIMP_METHOD, HR_RESERVE_TRIMP_VERSION,
    MetricOrigin, MetricResultBuilder, input_ref,
};

use super::{MetricProvenance, MetricQualityFlag, MetricResult};

pub const TRIMP_INTERPRETATION_COVERAGE_GATE: f64 = 0.95;
const TRIMP_COEFFICIENT_A: f64 = 0.64;
const TRIMP_COEFFICIENT_B: f64 = 1.92;

/// Effective athlete profile for a date.
#[derive(Clone, Debug, PartialEq, serde::Deserialize, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AthleteProfileEntry {
    pub effective_date: String,
    pub resting_hr_bpm: i64,
    pub max_hr_bpm: i64,
    pub zone1_max_bpm: i64,
    pub zone2_max_bpm: i64,
    pub zone3_max_bpm: i64,
    pub zone4_max_bpm: i64,
    pub cadence_unit: CadenceUnit,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Deserialize, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub enum CadenceUnit {
    Steps,
    Strides,
}

impl AthleteProfileEntry {
    pub fn validate(&self) -> Result<(), String> {
        if !valid_local_date(&self.effective_date) {
            return Err("profile effective date must be YYYY-MM-DD".to_owned());
        }
        if self.resting_hr_bpm <= 0 {
            return Err("resting heart rate must be positive".to_owned());
        }
        if self.max_hr_bpm <= self.resting_hr_bpm {
            return Err("max heart rate must be greater than resting heart rate".to_owned());
        }
        let zones = [
            self.zone1_max_bpm,
            self.zone2_max_bpm,
            self.zone3_max_bpm,
            self.zone4_max_bpm,
        ];
        if zones[0] <= self.resting_hr_bpm
            || zones.windows(2).any(|pair| pair[0] >= pair[1])
            || zones[3] > self.max_hr_bpm
        {
            return Err(format!(
                "zone boundaries must satisfy rest {} < z1 < z2 < z3 < z4 <= max {}",
                self.resting_hr_bpm, self.max_hr_bpm
            ));
        }
        Ok(())
    }

    /// Version identity used in metric provenance and series invalidation.
    pub fn version_ref(&self) -> String {
        format!("profile@{}", self.effective_date)
    }

    fn zone_of(&self, heart_rate_bpm: f64) -> usize {
        let zones = [
            self.zone1_max_bpm as f64,
            self.zone2_max_bpm as f64,
            self.zone3_max_bpm as f64,
            self.zone4_max_bpm as f64,
        ];
        zones
            .iter()
            .position(|boundary| heart_rate_bpm <= *boundary)
            .map(|index| index + 1)
            .unwrap_or(5)
    }
}

/// Normalize the FIT session average cadence to the owner's selected unit.
/// FIT running cadence is recorded as strides/min; walking cadence is
/// recorded as steps/min. Other sports stay source-only rather than being
/// relabeled as running steps or strides.
pub fn normalized_average_cadence(
    session: &super::MetricSession,
    profile: Option<&AthleteProfileEntry>,
) -> MetricResult {
    let unit = profile
        .map(|profile| match profile.cadence_unit {
            CadenceUnit::Steps => "steps/min",
            CadenceUnit::Strides => "strides/min",
        })
        .unwrap_or("cadence/min");
    let builder = MetricResultBuilder::new(
        "average_cadence",
        "Average cadence",
        unit,
        MetricOrigin::Calculated,
        MetricProvenance::new(
            CADENCE_METHOD,
            CADENCE_VERSION,
            vec![
                input_ref("activity", &session.activity_id),
                input_ref("session", &session.source_session_id),
                profile
                    .map(AthleteProfileEntry::version_ref)
                    .unwrap_or_else(|| "profile:none".to_owned()),
            ],
        ),
    );
    let Some(profile) = profile else {
        return builder.unavailable("no effective profile cadence unit");
    };
    let Some(raw) = session.raw_avg_cadence.filter(|value| *value > 0.0) else {
        return builder.unavailable("source session has no average cadence");
    };
    let value = match (session.sport.as_str(), profile.cadence_unit) {
        ("running", CadenceUnit::Steps) => raw * 2.0,
        ("running", CadenceUnit::Strides) => raw,
        ("walking", CadenceUnit::Steps) => raw,
        ("walking", CadenceUnit::Strides) => raw / 2.0,
        _ => {
            return builder
                .unavailable("cadence normalization is defined only for running and walking");
        }
    };
    builder.value(value, None, Vec::new())
}

pub fn valid_local_date(date: &str) -> bool {
    chrono::NaiveDate::parse_from_str(date, "%Y-%m-%d").is_ok()
}

/// HR-reserve TRIMP over the accepted HR timeline of a session.
///
/// `f(r) = r · a · e^(b·r)` with the PRD's named uncalibrated coefficients,
/// integrated trapezoidally over accepted intervals; no terminal bonus second
/// and no extrapolation across gaps.
pub fn hr_reserve_trimp(
    session: &super::MetricSession,
    timeline: &super::timeline::Timeline,
    profile: Option<&AthleteProfileEntry>,
) -> MetricResult {
    let builder = MetricResultBuilder::new(
        "hr_reserve_trimp",
        "HR-reserve TRIMP",
        "AU",
        MetricOrigin::Calculated,
        MetricProvenance::new(
            HR_RESERVE_TRIMP_METHOD,
            HR_RESERVE_TRIMP_VERSION,
            vec![
                input_ref("activity", &session.activity_id),
                input_ref("session", &session.source_session_id),
                profile
                    .map(AthleteProfileEntry::version_ref)
                    .unwrap_or_else(|| "profile:none".to_owned()),
            ],
        ),
    );
    let Some(profile) = profile else {
        return builder.unavailable("no effective athlete profile with resting and max HR");
    };
    if timeline.active_seconds <= 0.0 {
        return builder.unavailable("no resolved running timeline for this session");
    }
    let mut total = 0.0;
    let mut covered = 0.0;
    let mut incompatible_hr = false;
    for interval in &timeline.hr_intervals {
        let Some((start_hr, end_hr)) = interval.start_value else {
            continue;
        };
        let rest = profile.resting_hr_bpm as f64;
        let max = profile.max_hr_bpm as f64;
        let reserve = max - rest;
        if start_hr < rest || end_hr < rest || start_hr > max || end_hr > max {
            incompatible_hr = true;
            continue;
        }
        let r_start = (start_hr - rest) / reserve;
        let r_end = (end_hr - rest) / reserve;
        let f_start = trimp_weight(r_start);
        let f_end = trimp_weight(r_end);
        total += interval.duration_seconds / 60.0 * (f_start + f_end) / 2.0;
        covered += interval.duration_seconds;
    }
    let ratio = covered / timeline.active_seconds;
    let coverage = super::MetricCoverage {
        covered_seconds: covered,
        total_seconds: timeline.active_seconds,
    };
    if incompatible_hr {
        let mut result = builder.unavailable(
            "heart-rate values outside the effective profile need correction before load interpretation",
        );
        result.coverage = Some(coverage);
        result
            .quality_flags
            .push(MetricQualityFlag::ProfileIncompatible);
        return result;
    }
    if ratio <= 0.0 {
        return builder.unavailable("no accepted heart-rate intervals for this session");
    }
    let mut flags = Vec::new();
    if timeline.assumed_unpaused {
        flags.push(MetricQualityFlag::AssumedUnpausedTimeline);
    }
    if ratio < TRIMP_INTERPRETATION_COVERAGE_GATE {
        flags.push(MetricQualityFlag::InsufficientCoverage);
    }
    builder.value(total, Some(coverage), flags)
}

fn trimp_weight(r: f64) -> f64 {
    r * TRIMP_COEFFICIENT_A * (TRIMP_COEFFICIENT_B * r).exp()
}

/// Zone distribution over accepted HR intervals with linear boundary
/// interpolation. Returns seconds per configured zone 1–5.
pub fn zone_distribution(
    timeline: &super::timeline::Timeline,
    profile: &AthleteProfileEntry,
) -> [f64; 5] {
    let mut zones = [0.0; 5];
    let boundaries = [
        profile.zone1_max_bpm,
        profile.zone2_max_bpm,
        profile.zone3_max_bpm,
        profile.zone4_max_bpm,
    ];
    for interval in &timeline.hr_intervals {
        let Some((start_hr, end_hr)) = interval.start_value else {
            continue;
        };
        let duration = interval.duration_seconds;
        if duration <= 0.0 {
            continue;
        }
        let slope = (end_hr - start_hr) / duration;
        // Boundaries strictly between the endpoints split the piece using
        // linear interpolation of HR over time; a boundary value itself
        // belongs to the zone it closes (explicit inclusion).
        let (lo_hr, hi_hr) = (start_hr.min(end_hr), start_hr.max(end_hr));
        let mut crossings: Vec<(f64, f64)> = boundaries
            .iter()
            .map(|boundary| *boundary as f64)
            .filter(|boundary| *boundary > lo_hr && *boundary < hi_hr)
            .map(|boundary| {
                let crossing_time = (boundary - start_hr) / slope;
                (boundary, crossing_time)
            })
            .collect();
        crossings.sort_by(|a, b| a.1.partial_cmp(&b.1).unwrap_or(std::cmp::Ordering::Equal));

        let mut pieces: Vec<(f64, f64)> = Vec::new(); // (duration, hr at piece start)
        let mut current_time = 0.0;
        let mut current_hr = start_hr;
        for (boundary, crossing_time) in crossings {
            let crossing_time = crossing_time.clamp(0.0, duration);
            if crossing_time > current_time {
                pieces.push((crossing_time - current_time, current_hr));
            }
            current_time = crossing_time;
            current_hr = boundary;
        }
        pieces.push((duration - current_time, current_hr));
        for (piece_duration, piece_hr) in pieces {
            if piece_duration > 0.0 {
                zones[profile.zone_of(piece_hr) - 1] += piece_duration;
            }
        }
    }
    zones
}

/// Session-RPE load: identified session duration in minutes × CR-10 RPE.
/// Own series; never substitutes for or adds to TRIMP.
pub fn session_rpe_load(
    session: &super::MetricSession,
    timeline: &super::timeline::Timeline,
) -> MetricResult {
    let builder = MetricResultBuilder::new(
        "session_rpe_load",
        "Session-RPE load",
        "AU",
        MetricOrigin::Calculated,
        MetricProvenance::new(
            super::SESSION_RPE_METHOD,
            super::SESSION_RPE_VERSION,
            vec![
                input_ref("activity", &session.activity_id),
                input_ref("session", &session.source_session_id),
            ],
        ),
    );
    let Some(rpe) = session.session_rpe else {
        return builder.unavailable("no session RPE recorded");
    };
    let (minutes, duration_source) =
        match (timeline.resolved_running_seconds, session.elapsed_seconds) {
            (Some(seconds), _) if seconds > 0.0 => (seconds / 60.0, "fit-timer"),
            (_, Some(seconds)) if seconds > 0.0 => (seconds / 60.0, "source-elapsed"),
            _ => return builder.unavailable("no identified session duration"),
        };
    // The identified duration is part of the contract: timer minutes when
    // available, otherwise the explicitly identified source duration.
    let mut provenance = builder.provenance();
    provenance
        .inputs
        .push(format!("duration:{duration_source}"));
    let mut flags = Vec::new();
    if timeline.assumed_unpaused {
        flags.push(MetricQualityFlag::AssumedUnpausedTimeline);
    }
    let detailed = MetricResultBuilder::new(
        "session_rpe_load",
        "Session-RPE load",
        "AU",
        MetricOrigin::Calculated,
        provenance,
    );
    detailed.value(rpe as f64 * minutes, None, flags)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn session(sport: &str, cadence: Option<f64>) -> super::super::MetricSession {
        super::super::MetricSession {
            source_session_id: "session".to_owned(),
            activity_id: "activity".to_owned(),
            local_date: "2026-01-01".to_owned(),
            sport: sport.to_owned(),
            start_time_utc: 0,
            end_time_utc: 1,
            distance_m: None,
            timer_seconds: Some(1.0),
            elapsed_seconds: Some(1.0),
            session_rpe: None,
            raw_avg_cadence: cadence,
            raw_avg_step_length_mm: None,
            lap_distances_m: Vec::new(),
        }
    }

    fn profile(unit: CadenceUnit) -> AthleteProfileEntry {
        AthleteProfileEntry {
            effective_date: "2026-01-01".to_owned(),
            resting_hr_bpm: 50,
            max_hr_bpm: 190,
            zone1_max_bpm: 100,
            zone2_max_bpm: 120,
            zone3_max_bpm: 140,
            zone4_max_bpm: 160,
            cadence_unit: unit,
        }
    }

    #[test]
    fn running_strides_are_normalized_to_steps_when_requested() {
        let result = normalized_average_cadence(
            &session("running", Some(83.0)),
            Some(&profile(CadenceUnit::Steps)),
        );
        assert_eq!(result.value, Some(166.0));
        assert_eq!(result.unit, "steps/min");
    }

    #[test]
    fn unsupported_sport_keeps_cadence_source_only() {
        let result = normalized_average_cadence(
            &session("cycling", Some(83.0)),
            Some(&profile(CadenceUnit::Steps)),
        );
        assert!(result.value.is_none());
        assert!(
            result
                .unavailable_reason
                .as_deref()
                .unwrap_or_default()
                .contains("running and walking")
        );
    }
}
