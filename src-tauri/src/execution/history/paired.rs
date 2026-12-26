//! Compare work at the same ordinal. A missed repetition never shifts the
//! later pairs, becomes a zero, or makes two non-adjacent efforts consecutive.
use super::{Execution, StepRole, pace};
use crate::{execution::Interval, planner::WorkoutStep};
use serde::Serialize;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Comparison {
    pub(super) pairs: Vec<Pair>,
    pub(super) current_pace: Option<f64>,
    pub(super) earlier_pace: Option<f64>,
    pace_delta: Option<f64>,
    active_recovery: Difference,
    elapsed_recovery: Difference,
    current_hr: usize,
    earlier_hr: usize,
    different_sources: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Pair {
    pub(super) number: usize,
    current: Split,
    earlier: Split,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct Split {
    pace: f64,
    seconds: f64,
    metres: f64,
    hr: Option<f64>,
}

#[derive(Debug, Serialize, Default)]
#[serde(rename_all = "camelCase")]
struct Difference {
    count: usize,
    current_mean: Option<f64>,
    earlier_mean: Option<f64>,
    mean_delta: Option<f64>,
}

impl Difference {
    fn include(&mut self, current: f64, earlier: f64) {
        self.count += 1;
        let old_current = self.current_mean.unwrap_or_default();
        let old_earlier = self.earlier_mean.unwrap_or_default();
        let n = self.count as f64;
        let current_mean = old_current + (current - old_current) / n;
        let earlier_mean = old_earlier + (earlier - old_earlier) / n;
        self.current_mean = Some(current_mean);
        self.earlier_mean = Some(earlier_mean);
        self.mean_delta = Some(current_mean - earlier_mean);
    }
}

fn work(execution: &Execution) -> impl Iterator<Item = (usize, &WorkoutStep)> {
    execution
        .steps
        .iter()
        .enumerate()
        .filter(|(_, s)| s.role == StepRole::Work)
}

pub(super) fn same_work(current: &Execution, earlier: &Execution) -> bool {
    let targets = |(_, s): (usize, &WorkoutStep)| {
        (
            s.target_kind,
            s.target_value,
            s.intensity_kind,
            s.intensity_low,
            s.intensity_high,
        )
    };
    work(current).map(targets).eq(work(earlier).map(targets))
}

fn measured(execution: &Execution, index: usize) -> Option<(&Interval, Split)> {
    let interval = &execution.intervals[execution.assignments[index].interval?];
    let seconds = interval.timer_seconds?;
    let metres = interval.distance_m?;
    if seconds <= 0. || metres <= 0. {
        return None;
    }
    Some((
        interval,
        Split {
            pace: pace(Some(seconds), Some(metres))?,
            seconds,
            metres,
            hr: interval.heart_rate_bpm,
        },
    ))
}

// Require a complete run of assigned recovery intervals between adjacent
// work steps. Unassigned activity and stops remain visible in elapsed gaps.
fn active(execution: &Execution, start: usize, end: usize) -> Option<f64> {
    let mut previous = execution.assignments[start].interval?;
    if end == start + 1 {
        return None;
    }
    let mut seconds = 0.;
    for i in start + 1..end {
        let j = execution.assignments[i].interval?;
        if j != previous + 1 || execution.steps[i].role != StepRole::Recovery {
            return None;
        }
        seconds += execution.intervals[j].timer_seconds.filter(|t| *t >= 0.)?;
        previous = j;
    }
    (execution.assignments[end].interval? == previous + 1).then_some(seconds)
}

fn mean<'a>(splits: impl Iterator<Item = &'a Split>) -> Option<f64> {
    let (seconds, metres) = splits.fold((0., 0.), |(t, d), split| {
        (t + split.seconds, d + split.metres)
    });
    pace(Some(seconds), Some(metres))
}

pub(super) fn compare(current: &Execution, earlier: &Execution) -> Comparison {
    let mut pairs = Vec::new();
    let mut previous = None;
    let mut active_recovery = Difference::default();
    let mut elapsed_recovery = Difference::default();
    let mut different_sources = false;
    for (number, ((now, _), (past, _))) in work(current).zip(work(earlier)).enumerate() {
        let (Some((a, left)), Some((b, right))) = (measured(current, now), measured(earlier, past))
        else {
            previous = None;
            continue;
        };
        different_sources |= a.source != b.source;
        if let Some((now_idx, past_idx, now_end, past_end)) = previous {
            if let (Some(x), Some(y)) = (
                active(current, now_idx, now),
                active(earlier, past_idx, past),
            ) {
                active_recovery.include(x, y);
            }
            if a.start_seconds >= now_end && b.start_seconds >= past_end {
                elapsed_recovery.include(a.start_seconds - now_end, b.start_seconds - past_end);
            }
        }
        previous = Some((now, past, a.end_seconds, b.end_seconds));
        pairs.push(Pair {
            number: number + 1,
            current: left,
            earlier: right,
        });
    }
    let current_pace = mean(pairs.iter().map(|p| &p.current));
    let earlier_pace = mean(pairs.iter().map(|p| &p.earlier));
    Comparison {
        current_pace,
        earlier_pace,
        pace_delta: current_pace.zip(earlier_pace).map(|(x, y)| x - y),
        active_recovery,
        elapsed_recovery,
        current_hr: pairs.iter().filter(|p| p.current.hr.is_some()).count(),
        earlier_hr: pairs.iter().filter(|p| p.earlier.hr.is_some()).count(),
        different_sources,
        pairs,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::execution::{review, reviews::tests::linked};
    fn six(seconds: f64, rest: f64) -> Execution {
        let (_dir, storage, id) = linked();
        let mut r = review(&storage.connection().unwrap(), &id)
            .unwrap()
            .unwrap();
        let work = r.steps[1].clone();
        let recovery = r.steps[2].clone();
        let interval = r.intervals[1].clone();
        let assignment = r.assignments[1].clone();
        r.steps.clear();
        r.intervals.clear();
        r.assignments.clear();
        r.saved = true;
        let mut elapsed = 0.;
        for _ in 0..6 {
            for (step, time, distance) in [(&work, seconds, 800.), (&recovery, rest, 100.)] {
                let mut step = step.clone();
                if step.role == StepRole::Work {
                    step.target_value = 800.;
                }
                r.steps.push(step);
                r.assignments.push(crate::execution::alignment::Assignment {
                    interval: Some(r.intervals.len()),
                    ..assignment.clone()
                });
                r.intervals.push(Interval {
                    start_seconds: elapsed,
                    end_seconds: elapsed + time,
                    timer_seconds: Some(time),
                    distance_m: Some(distance),
                    ..interval.clone()
                });
                elapsed += time;
            }
        }
        r
    }

    #[test]
    fn five_of_six_with_longer_recoveries_and_missing_hr() {
        let mut now = six(206.4, 90.);
        let past = six(210.4, 60.);
        now.assignments[10].interval = None;
        now.intervals[2].heart_rate_bpm = None;
        now.intervals[8].heart_rate_bpm = None;
        let comparison = compare(&now, &past);
        assert_eq!(comparison.pairs.len(), 5);
        assert_eq!(comparison.current_pace, Some(258.));
        assert_eq!(comparison.earlier_pace, Some(263.));
        assert_eq!(comparison.pace_delta, Some(-5.));
        assert_eq!(comparison.active_recovery.count, 4);
        assert_eq!(comparison.active_recovery.mean_delta, Some(30.));
        assert_eq!((comparison.current_hr, comparison.earlier_hr), (3, 5));
        now.assignments[4].interval = None;
        now.assignments[1].interval = None;
        let partial = compare(&now, &past);
        assert_eq!(
            partial.pairs.iter().map(|p| p.number).collect::<Vec<_>>(),
            [1, 2, 4, 5]
        );
        assert_eq!(partial.elapsed_recovery.count, 2);
        assert_eq!(partial.active_recovery.count, 1);
    }
}
