//! Order-preserving alignment of planned steps to observed intervals.
//! This is a suggestion, not a measure of adherence. Neither the requested
//! intensity nor actual pace or heart rate may influence the correspondence.
use super::{Interval, MAX_INTERVALS};
use crate::planner::{StepTargetKind, WorkoutStep};
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Assignment {
    /// Index into the reconstructed interval list, distinct from a FIT lap ordinal.
    pub interval: Option<usize>,
    pub confidence: String,
}

// Integer scores make ties reproducible. Skipping either side is free;
// a match earns 400 points minus thousandths of relative target error.
// Beyond 35% error, leave the observations available for manual review.
const EXACT: u32 = 400;
const LIKELY: u32 = EXACT - 100;
const AMBIGUITY_MARGIN: u32 = 30;

fn gain(step: &WorkoutStep, observed: &Interval) -> u32 {
    let value = match step.target_kind {
        StepTargetKind::Duration => observed.timer_seconds,
        StepTargetKind::Distance => observed.distance_m,
    };
    let Some(value) = value else { return 0 };
    if step.target_value <= 0.0 || value <= 0.0 {
        return 0;
    }
    let error = (value - step.target_value).abs() / step.target_value;
    if error <= 0.35 {
        EXACT - (error * 1_000.0).round() as u32
    } else {
        0
    }
}

/// Return one suggestion for each expanded step. Intervals can be skipped
/// but never reused. The bounded prefix table occupies at most ~9 MB.
pub fn align(steps: &[WorkoutStep], intervals: &[Interval]) -> Vec<Assignment> {
    let mut result = vec![
        Assignment {
            interval: None,
            confidence: "unmatched".into()
        };
        steps.len()
    ];
    let (n, m) = (steps.len(), intervals.len());
    if n == 0 || m == 0 || n > MAX_INTERVALS || m > MAX_INTERVALS {
        return result;
    }

    // prefix[i][j] is the best total for steps[..i] and intervals[..j].
    let mut prefix = vec![vec![0u32; m + 1]; n + 1];
    for (i, step) in steps.iter().enumerate() {
        for (j, interval) in intervals.iter().enumerate() {
            prefix[i + 1][j + 1] = prefix[i][j + 1]
                .max(prefix[i + 1][j])
                .max(prefix[i][j] + gain(step, interval));
        }
    }

    // Prefer earlier observations/steps on a tie. Where an equally good
    // alignment disagrees, the selected pair will be marked uncertain below.
    let mut j = m;
    for i in (0..n).rev() {
        while j > 0 && prefix[i + 1][j] == prefix[i + 1][j - 1] {
            j -= 1;
        }
        if prefix[i + 1][j] > prefix[i][j] {
            j -= 1;
            result[i].interval = Some(j);
        }
    }

    // For each selected pair, ask what the entire sequence would score
    // if this step were skipped or matched to any other interval. Equal
    // lengths elsewhere are not ambiguous if the sequence rules them out.
    let best = prefix[n][m];
    let mut suffix = vec![0u32; m + 1];
    let mut row = vec![0u32; m + 1];
    for i in (0..n).rev() {
        // suffix[j] is the best total for steps[i+1..] and intervals[j..].
        let mut alternative = prefix[i][m]; // skip this step after all intervals
        for j in (0..m).rev() {
            let pair = gain(&steps[i], &intervals[j]) + suffix[j + 1];
            row[j] = row[j + 1].max(suffix[j]).max(pair);
            alternative = alternative.max(prefix[i][j] + suffix[j]);
            if result[i].interval != Some(j) {
                alternative = alternative.max(prefix[i][j] + pair);
            }
        }
        if let Some(selected) = result[i].interval {
            let close = gain(&steps[i], &intervals[selected]) >= LIKELY;
            result[i].confidence = if close && best > alternative + AMBIGUITY_MARGIN {
                "likely"
            } else {
                "uncertain"
            }
            .into();
        }
        std::mem::swap(&mut row, &mut suffix);
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        execution::expand,
        planner::{StepIntensityKind, StepRole, WorkoutBlock},
    };

    fn work(distance: f64) -> WorkoutStep {
        WorkoutStep {
            id: "work".into(),
            role: StepRole::Work,
            target_kind: StepTargetKind::Distance,
            target_value: distance,
            intensity_kind: None,
            intensity_low: None,
            intensity_high: None,
        }
    }

    fn observed(metres: f64) -> Interval {
        Interval {
            start_seconds: 0.0,
            end_seconds: 100.0,
            timer_seconds: Some(100.0),
            distance_m: Some(metres),
            pace_seconds_per_km: None,
            heart_rate_bpm: None,
            source: "lap".into(),
            lap_ordinal: None,
        }
    }

    #[test]
    fn repeat_positions_disambiguate_equal_distances_and_use_active_time() {
        let recovery = WorkoutStep {
            id: "recovery".into(),
            role: StepRole::Recovery,
            target_kind: StepTargetKind::Duration,
            target_value: 50.0,
            ..work(400.)
        };
        let mut block = WorkoutBlock {
            id: "series".into(),
            repeat_count: Some(3),
            steps: vec![work(400.), recovery],
        };
        let steps = expand(std::slice::from_ref(&block)).unwrap();
        assert_eq!(steps.len(), 6);
        assert_eq!(steps[3].id, "recovery");
        let rest = Interval {
            timer_seconds: Some(50.),
            ..observed(90.)
        };
        let samples = [
            observed(400.),
            rest.clone(),
            observed(405.),
            rest.clone(),
            observed(398.),
            rest,
        ];
        for (i, suggestion) in align(&steps, &samples).iter().enumerate() {
            assert_eq!(suggestion.interval, Some(i));
            assert_eq!(suggestion.confidence, "likely");
        }
        block.repeat_count = Some(u32::MAX);
        assert!(expand(&[block]).is_err());
    }

    #[test]
    fn skips_extras_and_missing_steps_without_shifting_the_rest() {
        let steps = [work(200.), work(400.), work(800.)];
        let samples = [observed(50.), observed(200.), observed(70.), observed(800.)];
        let result = align(&steps, &samples);
        assert_eq!(result[0].interval, Some(1));
        assert_eq!(result[1].interval, None);
        assert_eq!(result[1].confidence, "unmatched");
        assert_eq!(result[2].interval, Some(3));
        assert_eq!(result[2].confidence, "likely");
    }

    #[test]
    fn missing_repetition_and_competing_splits_are_uncertain() {
        let result = align(
            &[work(400.), work(400.), work(900.)],
            &[observed(400.), observed(900.)],
        );
        assert_eq!(result[0].interval, Some(0));
        assert_eq!(result[0].confidence, "uncertain");
        assert_eq!(result[1].interval, None);
        assert_eq!(result[2].confidence, "likely");

        let steps = [work(400.)];
        let result = align(&steps, &[observed(395.), observed(400.)]);
        assert_eq!(result[0].interval, Some(1));
        assert_eq!(result[0].confidence, "uncertain");
        assert_eq!(align(&steps, &[observed(325.)])[0].confidence, "uncertain");
        assert_eq!(align(&steps, &[observed(1000.)])[0].confidence, "unmatched");
    }

    #[test]
    fn faster_pace_and_intensity_targets_never_break_a_tie() {
        let mut step = work(400.);
        let first = Interval {
            pace_seconds_per_km: Some(350.),
            heart_rate_bpm: Some(135.),
            ..observed(400.)
        };
        let second = Interval {
            pace_seconds_per_km: Some(250.),
            heart_rate_bpm: Some(165.),
            ..observed(400.)
        };
        let intervals = [first, second];
        let expected = align(std::slice::from_ref(&step), &intervals);
        assert_eq!(expected[0].interval, Some(0));
        assert_eq!(expected[0].confidence, "uncertain");
        for (kind, low) in [
            (StepIntensityKind::Pace, 245.),
            (StepIntensityKind::HeartRate, 160.),
        ] {
            step.intensity_kind = Some(kind);
            step.intensity_low = Some(low);
            step.intensity_high = Some(low + 10.);
            assert_eq!(align(std::slice::from_ref(&step), &intervals), expected);
        }
    }

    #[test]
    fn missing_target_channel_and_oversized_inputs_do_not_force_a_match() {
        let steps = [work(400.)];
        let missing = Interval {
            distance_m: None,
            ..observed(400.)
        };
        let expected = align(&steps, &[]);
        assert_eq!(align(&steps, &[missing]), expected);
        assert_eq!(
            align(&steps, &vec![observed(400.); MAX_INTERVALS + 1]),
            expected
        );
    }
}
