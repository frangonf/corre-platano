//! Deterministic metric engine.
//!
//! Pure domain module: no Tauri types. Every calculation returns a
//! [`MetricResult`] carrying value, unit, origin, provenance, coverage,
//! quality flags and — when absent — an explicit unavailable reason.

pub mod chart;
pub mod daily;
pub mod distance;
pub mod efficiency;
pub mod load;
pub mod report;
pub mod timeline;

use serde::{Deserialize, Serialize};

pub const HR_RESERVE_TRIMP_METHOD: &str = "hr-reserve-trimp";
pub const HR_RESERVE_TRIMP_VERSION: &str = "1";
pub const SESSION_RPE_METHOD: &str = "session-rpe";
pub const SESSION_RPE_VERSION: &str = "1";
pub const DAILY_SERIES_VERSION: &str = "1";
pub const DISTANCE_RECONSTRUCTION_METHOD: &str = "distance-reconstruction";
pub const DISTANCE_RECONSTRUCTION_VERSION: &str = "1";
pub const GRADE_METHOD: &str = "grade";
pub const GRADE_VERSION: &str = "1";
pub const GAP_METHOD: &str = "gap-minetti";
pub const GAP_VERSION: &str = "1";
pub const EFFICIENCY_METHOD: &str = "efficiency";
pub const EFFICIENCY_VERSION: &str = "1";
pub const CADENCE_METHOD: &str = "cadence-normalization";
pub const CADENCE_VERSION: &str = "1";
pub const RECORDED_PACE_METHOD: &str = "recorded-distance-pace";
pub const RECORDED_PACE_VERSION: &str = "1";

/// Maximum relative residual against session and lap totals for which
/// reconstructed distance may power records, pace curves, grade and GAP.
/// Tunable named constant; see the S2 decision record (Option A).
pub const DISTANCE_ELIGIBLE_RESIDUAL: f64 = 0.02;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum MetricOrigin {
    Recorded,
    Calculated,
    Estimated,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MetricProvenance {
    pub method: String,
    pub method_version: String,
    pub inputs: Vec<String>,
}

impl MetricProvenance {
    pub fn new(method: &str, version: &str, inputs: Vec<String>) -> Self {
        Self {
            method: method.to_owned(),
            method_version: version.to_owned(),
            inputs,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MetricCoverage {
    pub covered_seconds: f64,
    pub total_seconds: f64,
}

impl MetricCoverage {
    pub fn ratio(&self) -> f64 {
        if self.total_seconds > 0.0 {
            self.covered_seconds / self.total_seconds
        } else {
            0.0
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum MetricQualityFlag {
    /// Observed subtotal kept although coverage sits below the 95% gate.
    InsufficientCoverage,
    /// The running timeline was inferred as one continuous interval.
    AssumedUnpausedTimeline,
    /// The result depends on reconstructed (not recorded) inputs.
    ReconstructedInputs,
    /// The day or series is incomplete: a known session lacks this method.
    PartialHistory,
    /// The series starts from the zero-history estimate, not an owner seed.
    SeededFromZero,
    /// Vendor values are shown as attributed source metadata.
    SourceMetadata,
    /// HR values fall outside the effective resting/max profile range.
    ProfileIncompatible,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MetricResult {
    pub metric: String,
    pub label: String,
    pub unit: String,
    pub origin: MetricOrigin,
    pub value: Option<f64>,
    pub provenance: MetricProvenance,
    pub coverage: Option<MetricCoverage>,
    pub quality_flags: Vec<MetricQualityFlag>,
    pub unavailable_reason: Option<String>,
}

/// Builder used by every calculator so unavailable results keep provenance.
#[derive(Debug)]
pub struct MetricResultBuilder {
    metric: &'static str,
    label: &'static str,
    unit: &'static str,
    origin: MetricOrigin,
    provenance: MetricProvenance,
}

impl MetricResultBuilder {
    pub fn new(
        metric: &'static str,
        label: &'static str,
        unit: &'static str,
        origin: MetricOrigin,
        provenance: MetricProvenance,
    ) -> Self {
        Self {
            metric,
            label,
            unit,
            origin,
            provenance,
        }
    }

    pub fn provenance(&self) -> MetricProvenance {
        self.provenance.clone()
    }

    pub fn value(
        &self,
        value: f64,
        coverage: Option<MetricCoverage>,
        quality_flags: Vec<MetricQualityFlag>,
    ) -> MetricResult {
        MetricResult {
            metric: self.metric.to_owned(),
            label: self.label.to_owned(),
            unit: self.unit.to_owned(),
            origin: self.origin,
            value: Some(value),
            provenance: self.provenance.clone(),
            coverage,
            quality_flags,
            unavailable_reason: None,
        }
    }

    pub fn unavailable(&self, reason: impl Into<String>) -> MetricResult {
        MetricResult {
            metric: self.metric.to_owned(),
            label: self.label.to_owned(),
            unit: self.unit.to_owned(),
            origin: self.origin,
            value: None,
            provenance: self.provenance.clone(),
            coverage: None,
            quality_flags: Vec::new(),
            unavailable_reason: Some(reason.into()),
        }
    }
}

/// One sample channel relevant to metric calculation.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct MetricSample {
    pub timestamp_utc: i64,
    pub heart_rate_bpm: Option<i64>,
    pub speed_mps: Option<f64>,
    /// Raw FIT cadence. Running is strides/min and walking is steps/min.
    pub raw_cadence: Option<f64>,
    /// Recorded FIT step length in millimetres.
    pub step_length_mm: Option<f64>,
    pub altitude_m: Option<f64>,
    pub position_lat_semicircles: Option<i64>,
    pub position_long_semicircles: Option<i64>,
    pub distance_m: Option<f64>,
}

/// One timer event (already filtered to the `timer` event kind).
#[derive(Clone, Debug, PartialEq)]
pub struct MetricTimerEvent {
    pub timestamp_utc: i64,
    pub event_type: String,
}

/// Session-level facts the calculators need.
#[derive(Clone, Debug)]
pub struct MetricSession {
    pub source_session_id: String,
    pub activity_id: String,
    pub local_date: String,
    pub sport: String,
    pub start_time_utc: i64,
    pub end_time_utc: i64,
    pub distance_m: Option<f64>,
    pub timer_seconds: Option<f64>,
    pub elapsed_seconds: Option<f64>,
    pub session_rpe: Option<i64>,
    /// Raw FIT session average cadence. Running FIT cadence is strides/min;
    /// walking cadence is steps/min. The normalizer applies the profile unit.
    pub raw_avg_cadence: Option<f64>,
    /// Recorded FIT session average step length in millimetres.
    pub raw_avg_step_length_mm: Option<f64>,
    pub lap_distances_m: Vec<Option<f64>>,
}

/// Recorded lap facts for effort metrics.
#[derive(Clone, Debug)]
pub struct LapRecord {
    pub ordinal: usize,
    pub start_time_utc: Option<i64>,
    pub end_time_utc: Option<i64>,
    pub distance_m: Option<f64>,
    pub timer_seconds: Option<f64>,
    pub avg_speed_mps: Option<f64>,
}

pub fn input_ref(kind: &str, id: &str) -> String {
    format!("{kind}:{id}")
}
