//! Deterministic replay of a sealed Android recording. Retain the original
//! event stream with millisecond offsets. The library stores whole seconds.
//! The first wall time anchors the run. Only monotonic offsets advance it.
use super::fit::{
    DecodedFit, DecodedLap, DecodedSample, DecodedSession, DecodedTimerEvent, LocalDateSource,
    sha256,
};
use crate::metrics::distance::haversine_m;
use chrono::{DateTime, FixedOffset};
use serde::Deserialize;
use std::collections::BTreeMap;

pub(crate) const VERSION: &str = "phone-recording/v1";
const INVALID: &str = "Invalid or incomplete phone recording";
const MAX_ELAPSED_MS: i64 = 86_400_000;
const MIN_COVERAGE: f64 = 0.95;

#[derive(Deserialize)]
struct Row {
    t: i64,
    #[serde(flatten)]
    event: Event,
}

#[derive(Deserialize)]
#[serde(tag = "event", rename_all = "camelCase")]
enum Event {
    Start {
        version: u8,
        utc: i64,
        offset: i32,
        sport: String,
    },
    Pause,
    Resume,
    Interrupted,
    Lap,
    Tick,
    Fix {
        lat: f64,
        lon: f64,
        accuracy: f64,
        age: i64,
        speed: Option<f64>,
    },
    GpsGap,
    Hr {
        bpm: i64,
    },
    HrGap,
    Stop,
}

#[derive(Default)]
struct Point {
    leg: usize,
    gps_break: bool,
    fix: Option<(i64, i64)>,
    speed: Option<f64>,
    accuracy: Option<f64>,
    hr: Option<i64>,
}

#[derive(Default)]
struct Track {
    metres: f64,
    covered: i64,
}

impl Track {
    fn estimate(&self, active: i64) -> Option<f64> {
        (active > 0 && self.covered as f64 >= MIN_COVERAGE * active as f64 && self.metres > 0.0)
            .then_some(self.metres)
    }
}

fn semicircles(degrees: f64) -> i64 {
    (degrees * 2147483648.0 / 180.0)
        .round()
        .clamp(i32::MIN as f64, i32::MAX as f64) as i64
}

fn observations(
    points: BTreeMap<i64, Point>,
    laps: &mut [DecodedLap],
) -> (Vec<DecodedSample>, Track) {
    let mut samples = Vec::with_capacity(points.len());
    let mut previous: Option<(i64, i64, i64)> = None;
    let mut last_leg = None;
    let mut totals = Track::default();
    let mut splits: Vec<Track> = laps.iter().map(|_| Track::default()).collect();
    for (time, mut point) in points {
        // A GPS loss followed by a new fix can fall in the same whole
        // second. The new fix may start an edge, never finish the old one.
        let changed_leg = last_leg.is_some_and(|leg| leg != point.leg);
        if point.gps_break || changed_leg {
            previous = None;
        }
        if let (Some((t, y, x)), Some((lat, lon))) = (previous, point.fix)
            && time - t <= 5
        {
            let dt = time - t;
            let m = haversine_m(y, x, lat, lon);
            if !m.is_finite() || m > 12.0 * dt as f64 {
                // A teleport invalidates the fix and breaks both adjoining edges.
                previous = None;
                point.fix = None;
                point.speed = None;
            } else {
                let metres = if point.speed.is_some_and(|s| s < 0.3) {
                    0.0
                } else {
                    m
                };
                totals.metres += metres;
                totals.covered += dt;
                let first =
                    laps.partition_point(|lap| lap.end_time_utc.is_some_and(|end| end <= t));
                for (i, lap) in laps.iter().enumerate().skip(first) {
                    let start = lap.start_time_utc.unwrap_or(t).max(t);
                    if start >= time {
                        break;
                    }
                    let seconds = lap.end_time_utc.unwrap_or(time).min(time) - start;
                    splits[i].covered += seconds;
                    splits[i].metres += metres * seconds as f64 / dt as f64;
                }
            }
        }
        // A reboot can make the duration of a pause unknowable. Keep an
        // explicit missing sample so route and HR consumers cannot bridge the
        // two legs even if the whole-second timer boundary is coincident.
        if changed_leg {
            samples.push(DecodedSample {
                ordinal: samples.len(),
                timestamp_utc: time,
                heart_rate_bpm: None,
                speed_mps: None,
                raw_cadence: None,
                altitude_m: None,
                position_lat_semicircles: None,
                position_long_semicircles: None,
                distance_m: None,
                step_length_mm: None,
                raw_fields_json: r#"{"timerBreak":true}"#.into(),
            });
        }
        last_leg = Some(point.leg);
        // A strap sample (including loss of contact) says nothing about GPS.
        // Retain the last accepted fix without inventing a position here.
        if let Some((lat, lon)) = point.fix {
            previous = Some((time, lat, lon));
        }
        samples.push(DecodedSample {
            ordinal: samples.len(),
            timestamp_utc: time,
            heart_rate_bpm: point.hr,
            speed_mps: point.speed,
            raw_cadence: None,
            altitude_m: None,
            position_lat_semicircles: point.fix.map(|pair| pair.0),
            position_long_semicircles: point.fix.map(|pair| pair.1),
            // Preserve GPS as GPS. The estimate is not a recorded odometer.
            distance_m: None,
            step_length_mm: None,
            raw_fields_json: serde_json::json!({"accuracyM":point.accuracy}).to_string(),
        });
    }
    for (lap, split) in laps.iter_mut().zip(splits) {
        lap.distance_m = split.estimate(lap.timer_seconds.unwrap_or_default() as i64);
        lap.raw_fields_json =
            serde_json::json!({"estimatedDistance":true,"gpsCoveredSeconds":split.covered})
                .to_string();
    }
    (samples, totals)
}

fn row(line: &str) -> Result<Row, &'static str> {
    if line.len() > 1024 {
        return Err(INVALID);
    }
    serde_json::from_str(line).map_err(|_| INVALID)
}

pub(crate) fn decode(bytes: &[u8]) -> Result<DecodedFit, &'static str> {
    if !bytes.ends_with(b"\n") || bytes.len() > 32 * 1024 * 1024 {
        return Err(INVALID);
    }
    let mut lines = std::str::from_utf8(bytes).map_err(|_| INVALID)?.lines();
    let Row {
        t: 0,
        event:
            Event::Start {
                version: 1,
                utc,
                offset,
                sport,
            },
    } = row(lines.next().ok_or(INVALID)?)?
    else {
        return Err(INVALID);
    };
    if !matches!(sport.as_str(), "running" | "walking") || !(-1080..=1080).contains(&offset) {
        return Err(INVALID);
    }
    let zone = FixedOffset::east_opt(offset * 60).ok_or(INVALID)?;
    let start = DateTime::from_timestamp_millis(utc).ok_or(INVALID)?;
    let local_date = start.with_timezone(&zone).date_naive().to_string();
    let epoch = start.timestamp();
    let mut events = Vec::new();
    let mut timer = |time, kind: &str| {
        events.push(DecodedTimerEvent {
            ordinal: events.len(),
            timestamp_utc: time,
            event: Some("timer".into()),
            event_type: Some(kind.into()),
            raw_fields_json: "{}".into(),
        })
    };
    timer(epoch, "start");
    let mut laps = Vec::new();
    let mut points = BTreeMap::<i64, Point>::new();
    let (mut last, mut active, mut lap_active, mut lap_start) = (0, 0, 0, epoch);
    let mut running = Some(epoch);
    let (mut leg, mut sealed, mut interruptions) = (0, false, 0);
    for line in lines {
        let Row { t, event } = row(line)?;
        if sealed || !(last..=MAX_ELAPSED_MS).contains(&t) || leg > 2048 || laps.len() > 1500 {
            return Err(INVALID);
        }
        last = t;
        let time = epoch + t / 1000;
        match event {
            Event::Pause | Event::Interrupted | Event::Stop => {
                sealed = matches!(event, Event::Stop);
                if matches!(event, Event::Interrupted) {
                    interruptions += 1;
                }
                if let Some(begin) = running.take() {
                    active += time - begin;
                    timer(time, "stop_all");
                } else if !sealed {
                    return Err(INVALID);
                }
            }
            Event::Resume if running.is_none() => {
                leg += 1;
                // Do not mix a pre-pause position with a fresh heart-rate
                // observation when both round into the same second.
                if let Some(point) = points.get_mut(&time) {
                    point.hr = None;
                    point.fix = None;
                    point.speed = None;
                }
                running = Some(time);
                timer(time, "start");
            }
            _ if running.is_none() => return Err(INVALID),
            Event::Lap | Event::Tick => {}
            Event::Fix {
                lat,
                lon,
                accuracy,
                age,
                speed,
            } => {
                let sample = points.entry(time).or_default();
                sample.leg = leg;
                sample.accuracy = Some(accuracy);
                let valid = (-90.0..=90.0).contains(&lat)
                    && (-180.0..=180.0).contains(&lon)
                    && accuracy > 0.0
                    && accuracy <= 15.0
                    && (0..=2000).contains(&age)
                    && speed.is_none_or(|s| (0.0..=12.0).contains(&s));
                sample.gps_break |= !valid;
                sample.fix = valid.then(|| (semicircles(lat), semicircles(lon)));
                sample.speed = speed.filter(|_| valid);
            }
            Event::GpsGap => {
                let sample = points.entry(time).or_default();
                sample.leg = leg;
                sample.gps_break = true;
                sample.fix = None;
                sample.speed = None;
            }
            Event::Hr { bpm } => {
                let sample = points.entry(time).or_default();
                sample.leg = leg;
                sample.hr = (1..=254).contains(&bpm).then_some(bpm);
            }
            Event::HrGap => {
                let sample = points.entry(time).or_default();
                sample.leg = leg;
                sample.hr = None;
            }
            _ => return Err(INVALID),
        }
        if matches!(event, Event::Lap | Event::Stop) {
            let total = active + running.map_or(0, |s| time - s);
            if total > lap_active {
                laps.push(DecodedLap {
                    ordinal: laps.len(),
                    message_index: None,
                    start_time_utc: Some(lap_start),
                    end_time_utc: Some(time),
                    timer_seconds: Some((total - lap_active) as f64),
                    elapsed_seconds: Some((time - lap_start) as f64),
                    distance_m: None,
                    avg_speed_mps: None,
                    avg_heart_rate_bpm: None,
                    trigger: Some(if sealed { "session_end" } else { "manual" }.into()),
                    raw_fields_json: "{}".into(),
                });
                lap_start = time;
                lap_active = total;
            }
        }
    }
    if !sealed || active == 0 {
        return Err(INVALID);
    }
    let (samples, track) = observations(points, &mut laps);
    let session=DecodedSession{
        ordinal:0,message_index:None,start_time_utc:epoch,end_time_utc:epoch+last/1000,
        local_date,local_date_source:LocalDateSource::PhoneOffset{offset_minutes:offset},
        sport,sub_sport:None,distance_m:track.estimate(active),timer_seconds:Some(active as f64),
        elapsed_seconds:Some((last/1000) as f64),moving_seconds:None,source_avg_speed_mps:None,
        avg_heart_rate_bpm:None,max_heart_rate_bpm:None,calories:None,total_ascent_m:None,total_descent_m:None,
        raw_avg_cadence:None,raw_max_cadence:None,
        raw_fields_json:serde_json::json!({"estimatedDistance":true,"gpsCoveredSeconds":track.covered,"interruptions":interruptions}).to_string(),
        laps,samples,timer_events:events,
    };
    Ok(DecodedFit {
        bytes: bytes.len(),
        sha256: sha256(bytes),
        parser_version: VERSION.into(),
        manufacturer: Some("CorrePlatano".into()),
        product_name: Some("Phone GPS".into()),
        sessions: vec![session],
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        import::service::{FitImportService, ImportFileStatus},
        storage::LibraryStorage,
    };

    const START: &str = r#"{"event":"start","t":0,"version":1,"id":"test","utc":1798155000000,"sport":"running","offset":120}
"#;
    fn stream(rows: &str) -> String {
        format!("{START}{rows}\n")
    }
    fn fix(t: i64, lon: f64) -> String {
        format!(
            r#"{{"event":"fix","t":{t},"lat":0.0,"lon":{lon},"age":200,"speed":2.2,"accuracy":3}}"#
        )
    }
    #[test]
    fn interleaved_strap_samples_do_not_change_gps_coverage_or_laps() {
        let run = |first: &str, second: &str| {
            let text = stream(&format!(
                r#"{}{first}
{{"event":"lap","t":1000}}
{}{second}
{}
{{"event":"stop","t":4000}}"#,
                fix(0, 0.0),
                fix(2000, 0.00004),
                fix(4000, 0.00008)
            ));
            decode(text.as_bytes()).unwrap().sessions.remove(0)
        };
        let gps = run("", "");
        let strap = run(
            r#"
{"event":"hr","t":1000,"bpm":135}"#,
            r#"
{"event":"hrGap","t":3000}"#,
        );
        assert!(gps.distance_m.is_some());
        assert_eq!(gps.distance_m, strap.distance_m);
        assert_eq!(gps.raw_fields_json, strap.raw_fields_json);
        assert_eq!(strap.samples[1].heart_rate_bpm, Some(135));
        assert_eq!(strap.samples[1].position_lat_semicircles, None);
        assert_eq!(strap.laps.len(), 2);
        for (a, b) in gps.laps.iter().zip(&strap.laps) {
            assert!(a.distance_m.is_some());
            assert_eq!(a.distance_m, b.distance_m);
            assert_eq!(a.raw_fields_json, b.raw_fields_json);
        }
    }

    #[test]
    fn gps_loss_and_rejected_fixes_still_break_edges() {
        for barrier in [
            r#"{"event":"gpsGap","t":1000}"#.to_owned(),
            r#"{"event":"gpsGap","t":2000}"#.to_owned(),
            fix(1000, 0.00002).replace("\"age\":200", "\"age\":5000"),
            fix(1000, 1.0),
        ] {
            let text = stream(&format!(
                r#"{}
{barrier}
{{"event":"hr","t":2000,"bpm":135}}
{}
{}
{{"event":"stop","t":4000}}"#,
                fix(0, 0.0),
                fix(2100, 0.00004),
                fix(4000, 0.00008)
            ));
            let result = decode(text.as_bytes()).unwrap();
            let run = &result.sessions[0];
            assert!(run.distance_m.is_none());
            let source: serde_json::Value = serde_json::from_str(&run.raw_fields_json).unwrap();
            assert_eq!(source["gpsCoveredSeconds"], 2);
        }
    }

    #[test]
    fn stopped_and_interrupted_time_never_add_motion() {
        let bytes = stream(&format!(
            r#"{}
{}
{{"event":"lap","t":2000}}
{{"event":"pause","t":2000}}
{{"event":"resume","t":7000}}
{}
{}
{{"event":"interrupted","t":9000}}
{{"event":"resume","t":109000}}
{}
{}
{{"event":"stop","t":111000}}"#,
            fix(0, 0.0),
            fix(2000, 0.00004),
            fix(7000, 2.0),
            fix(9000, 2.00004),
            fix(109000, 3.0),
            fix(111000, 3.00004)
        ));
        let record = decode(bytes.as_bytes()).unwrap();
        let s = &record.sessions[0];
        assert_eq!(s.timer_seconds, Some(6.0));
        assert_eq!(s.elapsed_seconds, Some(111.0));
        assert!((s.distance_m.unwrap() - 13.34).abs() < 0.1);
        assert_eq!(s.laps.len(), 2);
        assert_eq!(s.laps[1].timer_seconds, Some(4.0));
        assert_eq!(s.timer_events.len(), 6);
        assert_eq!(
            s.local_date_source,
            LocalDateSource::PhoneOffset {
                offset_minutes: 120
            }
        );
        assert_eq!(record.parser_version, VERSION);
    }

    #[test]
    fn zero_elapsed_interruption_still_breaks_route_continuity() {
        let bytes = stream(&format!(
            r#"{}
{{"event":"interrupted","t":5000}}
{{"event":"resume","t":5000}}
{}
{{"event":"stop","t":7000}}"#,
            fix(4000, 0.0),
            fix(6000, 0.5)
        ));
        let record = decode(bytes.as_bytes()).unwrap();
        let s = &record.sessions[0];
        assert_eq!(s.timer_seconds, Some(7.0));
        assert_eq!(s.samples.len(), 3);
        assert!(s.samples[1].position_lat_semicircles.is_none());
        assert!(s.samples[1].heart_rate_bpm.is_none());
        assert!(s.distance_m.is_none());
    }
    #[test]
    fn no_estimate_from_bad_fixes_or_missing_time() {
        for second in [
            fix(2000, 1.0), // teleport
            fix(2000, 0.00004).replace("\"age\":200", "\"age\":5000"),
            fix(2000, 0.00004).replace("\"accuracy\":3", "\"accuracy\":100"),
            fix(2000, 0.00004).replace("\"speed\":2.2", "\"speed\":0.0"),
        ] {
            let text = stream(&format!(
                "{}\n{}\n{{\"event\":\"stop\",\"t\":2000}}",
                fix(0, 0.0),
                second
            ));
            assert_eq!(
                decode(text.as_bytes()).unwrap().sessions[0].distance_m,
                None
            );
        }
        let text = stream(&format!(
            "{}\n{}\n{}\n{{\"event\":\"stop\",\"t\":20000}}",
            fix(0, 0.0),
            fix(1000, 0.00002),
            fix(20000, 0.0004)
        ));
        assert_eq!(
            decode(text.as_bytes()).unwrap().sessions[0].distance_m,
            None
        );
    }

    #[test]
    fn save_retry_preserves_original_and_hr_gap() {
        let text = stream(
            r#"{"event":"hr","t":1000,"bpm":135}
{"event":"hrGap","t":2000}
{"event":"hr","t":3000,"bpm":145}
{"event":"pause","t":5000}
{"event":"stop","t":12000}"#,
        );
        let tmp = tempfile::tempdir().unwrap();
        let storage = LibraryStorage::open(tmp.path(), "UTC").unwrap();
        let service = FitImportService::new(storage.clone());
        let save = || {
            service
                .import_bytes("phone-workout.jsonl", text.as_bytes())
                .unwrap()
        };
        let saved = save();
        let retry = save();
        assert_eq!(retry.status, ImportFileStatus::ExactDuplicate);
        assert_eq!(saved.activity_ids, retry.activity_ids);
        let session = storage
            .session_metric_data(&saved.activity_ids[0], None)
            .unwrap()
            .unwrap();
        assert_eq!(session.samples.len(), 3);
        assert_eq!(session.samples[1].heart_rate_bpm, None);
        assert_eq!(session.session.timer_seconds, Some(5.0));
        assert_eq!(session.session.distance_m, None);
        let path = storage
            .originals_path()
            .join(format!("{}.fit", sha256(text.as_bytes())));
        assert_eq!(std::fs::read(path).unwrap(), text.as_bytes());
    }

    #[test]
    fn reject_unsealed_regressing_or_impossible_journals() {
        for rows in [
            r#"{"event":"tick","t":5000}"#,
            r#"{"event":"stop","t":0}"#,
            r#"{"event":"stop","t":90000000}"#,
            r#"{"event":"pause","t":2000}
{"event":"hr","t":3000,"bpm":110}
{"event":"stop","t":5000}"#,
            r#"{"event":"pause","t":5000}
{"event":"stop","t":4000}"#,
            r#"{"event":"stop","t":1000}
{"event":"stop","t":2000}"#,
        ] {
            assert!(decode(stream(rows).as_bytes()).is_err());
        }
    }

    #[test]
    fn native_journal_replays_restarts_with_a_new_boot_clock() {
        // Synthetic journal emitted by RecordingJournal with a simulated reboot.
        let bytes = br#"{"event":"start","t":0,"version":1,"utc":1798251910102,"sport":"walking","id":"test-session","offset":60,"clock":333000,"boot":1,"active":0,"laps":0,"running":true}
{"event":"lap","t":5000,"clock":338000,"boot":1,"active":5000,"running":true,"laps":1}
{"event":"pause","t":5000,"clock":338000,"boot":1,"active":5000,"running":false,"laps":1}
{"event":"resume","t":25000,"clock":358000,"boot":1,"active":5000,"running":true,"laps":1}
{"event":"tick","t":37000,"clock":370000,"boot":1,"active":17000,"running":true,"laps":1}
{"event":"interrupted","t":37000,"clock":370000,"boot":1,"active":17000,"running":false,"laps":1}
{"event":"resume","t":137000,"clock":470000,"boot":1,"active":17000,"running":true,"laps":1}
{"event":"tick","t":151000,"clock":484000,"boot":1,"active":31000,"running":true,"laps":1}
{"event":"interrupted","t":151000,"clock":484000,"boot":1,"active":31000,"running":false,"laps":1}
{"event":"resume","t":151000,"clock":35000,"boot":2,"active":31000,"running":true,"laps":1}
{"event":"stop","t":155000,"clock":39000,"boot":2,"active":35000,"running":false,"laps":1}
"#;
        let result = decode(bytes).unwrap();
        let run = &result.sessions[0];
        assert_eq!(run.timer_seconds, Some(35.));
        assert_eq!(run.elapsed_seconds, Some(155.));
        assert_eq!(run.laps.len(), 2);
        let source: serde_json::Value = serde_json::from_str(&run.raw_fields_json).unwrap();
        assert_eq!(source["interruptions"], 2);
    }
}
