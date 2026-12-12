//! FIT workout export. Only structure, sport and targets leave the planner.
use crate::{
    library::LibraryRuntime,
    planner::{PlanStatus, StepIntensityKind, StepRole, StepTargetKind, WorkoutBlock, WorkoutStep},
};

fn crc(bytes: &[u8]) -> u16 {
    let mut sum = 0u16;
    for byte in bytes {
        sum ^= u16::from(*byte);
        for _ in 0..8 {
            sum = if sum & 1 != 0 {
                (sum >> 1) ^ 0xa001
            } else {
                sum >> 1
            };
        }
    }
    sum
}
fn define(buf: &mut Vec<u8>, global: u8, fields: &[[u8; 3]]) {
    buf.extend([0x40, 0, 0, global, 0, fields.len() as u8]);
    buf.extend(fields.iter().flatten());
}
fn scaled(n: f64) -> Result<u32, String> {
    if !n.is_finite() || n.round() < 1. || n.round() >= f64::from(u32::MAX) {
        return Err("Target outside FIT range".into());
    }
    Ok(n.round() as u32)
}
const UNUSED: u32 = u32::MAX;
struct Step {
    duration: u8,
    value: u32,
    target: u8,
    zone: u32,
    min: u32,
    max: u32,
    intensity: u8,
}
impl TryFrom<&WorkoutStep> for Step {
    type Error = String;
    fn try_from(s: &WorkoutStep) -> Result<Self, String> {
        let (duration, scale) = match s.target_kind {
            StepTargetKind::Duration => (0, 1000.),
            StepTargetKind::Distance => (1, 100.),
        };
        let intensity = match s.role {
            StepRole::Warmup => 2,
            StepRole::Cooldown => 3,
            StepRole::Work => 0,
            StepRole::Recovery => 4,
        };
        let (target, zone, min, max) = match (s.intensity_kind, s.intensity_low, s.intensity_high) {
            (None, None, None) => (2, 0, UNUSED, UNUSED),
            // A lower pace in seconds/km is a higher speed in millimetres/second.
            (Some(StepIntensityKind::Pace), Some(low), Some(high)) => {
                (0, 0, scaled(1_000_000. / high)?, scaled(1_000_000. / low)?)
            }
            (Some(StepIntensityKind::HeartRate), Some(low), Some(high))
                if low >= 1. && high <= 255. =>
            {
                (1, 0, scaled(low + 100.)?, scaled(high + 100.)?)
            }
            (Some(StepIntensityKind::HeartRateZone), Some(low), Some(high))
                if low == high && (1.0..=5.0).contains(&low) =>
            {
                (1, scaled(low)?, UNUSED, UNUSED)
            }
            _ => return Err("Unsupported FIT target".into()),
        };
        Ok(Self {
            duration,
            value: scaled(s.target_value * scale)?,
            target,
            zone,
            min,
            max,
            intensity,
        })
    }
}
fn encode(sport: &str, blocks: &[WorkoutBlock], created: u32) -> Result<Vec<u8>, String> {
    let sport = match sport {
        "running" => 1,
        "walking" => 11,
        _ => return Err("Unsupported sport".into()),
    };
    let mut steps = vec![];
    for block in blocks {
        let first = steps.len() as u32;
        for step in &block.steps {
            steps.push(Step::try_from(step)?)
        }
        if let Some(repeats) = block.repeat_count {
            steps.push(Step {
                duration: 6,
                value: first,
                target: 2,
                zone: repeats,
                min: UNUSED,
                max: UNUSED,
                intensity: 0,
            })
        }
    }
    if steps.is_empty() || steps.len() > 60 {
        return Err("Invalid step count".into());
    }
    let mut data = vec![];
    // FileId (development manufacturer). Generate a file identifier without device identifiers.
    let mut serial = [0; 4];
    getrandom::fill(&mut serial).map_err(|_| "No serial")?;
    serial[0] |= 1;
    define(
        &mut data,
        0,
        &[
            [0, 1, 0],
            [1, 2, 0x84],
            [2, 2, 0x84],
            [3, 4, 0x8c],
            [4, 4, 0x86],
        ],
    );
    data.extend([0, 5, 255, 0, 1, 0]);
    data.extend(serial);
    data.extend(created.to_le_bytes());
    // Workout and WorkoutStep definitions, little endian, reusing local message 0.
    define(&mut data, 26, &[[4, 1, 0], [6, 2, 0x84], [8, 13, 7]]);
    data.extend([0, sport]);
    data.extend((steps.len() as u16).to_le_bytes());
    data.extend(b"CorrePlatano\0");
    define(
        &mut data,
        27,
        &[
            [254, 2, 0x84],
            [1, 1, 0],
            [2, 4, 0x86],
            [3, 1, 0],
            [4, 4, 0x86],
            [5, 4, 0x86],
            [6, 4, 0x86],
            [7, 1, 0],
        ],
    );
    for (i, step) in steps.iter().enumerate() {
        data.push(0);
        data.extend((i as u16).to_le_bytes());
        data.push(step.duration);
        data.extend(step.value.to_le_bytes());
        data.push(step.target);
        for value in [step.zone, step.min, step.max] {
            data.extend(value.to_le_bytes())
        }
        data.push(step.intensity);
    }
    let mut out = vec![14, 0x10, 0, 0];
    out.extend((data.len() as u32).to_le_bytes());
    out.extend(b".FIT");
    out.extend(crc(&out).to_le_bytes());
    out.extend(data);
    out.extend(crc(&out).to_le_bytes());
    Ok(out)
}
#[tauri::command]
pub async fn save_workout(
    app: tauri::AppHandle,
    library: tauri::State<'_, LibraryRuntime>,
    day: String,
    plan_id: String,
    revision: i64,
) -> Result<bool, String> {
    let storage = library.storage.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let plan = storage
            .planner_calendar(&day, &day)
            .map_err(|e| e.to_string())?
            .plans
            .into_iter()
            .find(|p| {
                p.id == plan_id && p.row_revision == revision && p.status == PlanStatus::Planned
            })
            .ok_or("Plan changed")?;
        let created = u32::try_from(chrono::Utc::now().timestamp() - 631065600)
            .map_err(|_| "Invalid clock")?;
        let bytes = encode(&plan.sport, &plan.blocks, created)?;
        crate::year::save_artifact(&app, "fit", &bytes)
    })
    .await
    .map_err(|e| e.to_string())?
}
#[cfg(test)]
mod tests {
    use super::*;
    use fitparser::profile::MesgNum;
    #[test]
    fn round_trips_time_distance_pace_repeats_and_crc() {
        let step = WorkoutStep {
            id: "private".into(),
            role: StepRole::Work,
            target_kind: StepTargetKind::Distance,
            target_value: 400.,
            intensity_kind: Some(StepIntensityKind::Pace),
            intensity_low: Some(250.),
            intensity_high: Some(300.),
        };
        let work = Step::try_from(&step).unwrap();
        assert_eq!((work.min, work.max, work.value), (3333, 4000, 40000));
        let rest = WorkoutStep {
            role: StepRole::Recovery,
            target_kind: StepTargetKind::Duration,
            target_value: 60.,
            intensity_kind: None,
            intensity_low: None,
            intensity_high: None,
            ..step.clone()
        };
        let block = WorkoutBlock {
            id: "no".into(),
            repeat_count: Some(4),
            steps: vec![step, rest],
        };
        let mut data = encode("running", &[block], 1_000_000_000).unwrap();
        let records = fitparser::from_bytes(&data).unwrap();
        assert_eq!(records.len(), 5);
        assert_eq!(records[1].kind(), MesgNum::Workout);
        assert!(
            records[2..]
                .iter()
                .all(|r| r.kind() == MesgNum::WorkoutStep)
        );
        assert!(
            records[3]
                .fields()
                .iter()
                .any(|f| f.name() == "duration_time" && f.value().to_string() == "60")
        );
        assert!(
            records[4]
                .fields()
                .iter()
                .any(|f| f.name() == "repeat_steps" && f.value().to_string() == "4")
        );
        data[25] ^= 1;
        assert!(fitparser::from_bytes(&data).is_err());
    }
}
