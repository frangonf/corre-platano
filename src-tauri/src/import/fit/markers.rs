//! Optional watch references. Never attach a workout spanning ambiguous sessions.
//! A definition index can repeat. The sequence position identifies the occurrence.
use super::{FitDataRecord, FitDecodeError, MesgNum, number_field, raw_json, string_field};
use crate::planner::{StepRole, StepTargetKind, WorkoutStep};
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Deserialize, Serialize)]
pub(crate) struct Marker {
    index: usize,
    role: Option<StepRole>,
    kind: StepTargetKind,
    target: f64,
}

impl Marker {
    pub(crate) fn agrees(&self, step: &WorkoutStep) -> bool {
        let scale = match self.kind {
            StepTargetKind::Duration => 1000.,
            StepTargetKind::Distance => 100.,
        };
        self.role.is_none_or(|role| role == step.role)
            && self.kind == step.target_kind
            && (self.target * scale).round() == (step.target_value * scale).round()
    }
}

fn index(record: &FitDataRecord, field: &str) -> Option<usize> {
    string_field(record, field)?.parse().ok()
}

fn role(record: &FitDataRecord) -> Option<Option<StepRole>> {
    Some(match string_field(record, "intensity").as_deref() {
        Some("warmup") => Some(StepRole::Warmup),
        Some("active" | "interval") => Some(StepRole::Work),
        Some("rest" | "recovery") => Some(StepRole::Recovery),
        Some("cooldown") => Some(StepRole::Cooldown),
        None => None,
        _ => return None,
    })
}

fn resolve(
    records: &[FitDataRecord],
    laps: &[&FitDataRecord],
    session: &FitDataRecord,
) -> Option<Vec<Marker>> {
    let mut workouts = records.iter().filter(|r| r.kind() == MesgNum::Workout);
    let workout = workouts.next()?;
    if workouts.next().is_some()
        || string_field(workout, "sport")? != string_field(session, "sport")?
    {
        return None;
    }
    let count = index(workout, "num_valid_steps")?;
    // Accept only finite, non-nested repeat blocks, bounded like the planner.
    if !(1..=60).contains(&count) || laps.len() > crate::execution::MAX_INTERVALS {
        return None;
    }
    let mut expanded: Vec<Marker> = Vec::new();
    let mut written = 0;
    let mut after_repeat = 0;
    for step in records.iter().filter(|r| r.kind() == MesgNum::WorkoutStep) {
        let id = index(step, "message_index")?;
        if id != written || id >= count {
            return None;
        }
        written += 1;
        if let Some(first) = index(step, "duration_step") {
            let times = index(step, "repeat_steps")?;
            if !(after_repeat..id).contains(&first) || !(2..=50).contains(&times) {
                return None;
            }
            let start = expanded.len().checked_sub(id - first)?;
            let end = expanded.len();
            if end + (times - 1) * (id - first) > laps.len() {
                return None;
            }
            for _ in 1..times {
                expanded.extend_from_within(start..end);
            }
            after_repeat = written;
        } else {
            let (kind, target) = if let Some(value) = number_field(step, "duration_time") {
                (StepTargetKind::Duration, value)
            } else {
                (
                    StepTargetKind::Distance,
                    number_field(step, "duration_distance")?,
                )
            };
            expanded.push(Marker {
                index: id,
                role: role(step)?,
                kind,
                target,
            });
        }
    }
    if written != count || expanded.len() != laps.len() {
        return None;
    }
    for (marker, lap) in expanded.iter_mut().zip(laps) {
        if index(lap, "wkt_step_index")? != marker.index {
            return None;
        }
        if let Some(role) = role(lap)? {
            if marker.role.is_some_and(|planned| planned != role) {
                return None;
            }
            marker.role = Some(role);
        }
    }
    Some(expanded)
}

pub(super) fn session_json(
    records: &[FitDataRecord],
    laps: &[&FitDataRecord],
    session: &FitDataRecord,
    single_session: bool,
) -> Result<String, FitDecodeError> {
    if !single_session
        || !laps
            .iter()
            .any(|lap| index(lap, "wkt_step_index").is_some())
    {
        return raw_json(session);
    }
    // Preserve all original session fields. The optional sibling is a projection
    // of numeric targets and roles only. No workout names or free text.
    let mut raw = serde_json::to_value(session).map_err(|e| FitDecodeError::new(e.to_string()))?;
    // An empty sequence records conflicting evidence for the review screen.
    raw["watchStepsV1"] = serde_json::json!(resolve(records, laps, session).unwrap_or_default());
    Ok(raw.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn reject_ambiguous_scope_reordered_or_missing_laps() {
        let bytes = include_bytes!("../../../tests/fixtures/synthetic-tagged.fit");
        let (records, _) = super::super::parse_records(bytes).unwrap();
        let session = records
            .iter()
            .find(|r| r.kind() == MesgNum::Session)
            .unwrap();
        let mut laps: Vec<_> = records
            .iter()
            .filter(|r| r.kind() == MesgNum::Lap)
            .collect();
        let markers = resolve(&records, &laps, session).unwrap();
        assert_eq!(
            markers.iter().map(|m| m.index).collect::<Vec<_>>(),
            [0, 1, 2, 1, 2, 1, 2, 4]
        );
        assert_eq!(
            session_json(&records, &laps, session, false).unwrap(),
            raw_json(session).unwrap()
        );
        laps.swap(2, 3);
        assert!(resolve(&records, &laps, session).is_none());
        laps.swap(2, 3);
        laps.remove(4);
        assert!(resolve(&records, &laps, session).is_none());
    }
}
