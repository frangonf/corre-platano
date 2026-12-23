//! Timed GPX tracks and TCX activities. Never promote GPS elapsed time to timer time.
use super::fit::sha256;
use super::fit::{DecodedFit, DecodedLap, DecodedSample, DecodedSession, local_date};
use chrono::{DateTime, FixedOffset};
use quick_xml::{
    Reader,
    events::{BytesStart, Event},
};

type Result<T> = std::result::Result<T, &'static str>;
const INVALID: &str = "Invalid or unsupported workout XML";
fn number(s: &str) -> Result<f64> {
    s.parse::<f64>()
        .ok()
        .filter(|v| v.is_finite())
        .ok_or(INVALID)
}
fn attribute(e: &BytesStart<'_>, name: &str) -> Result<String> {
    let attr = e
        .try_get_attribute(name)
        .map_err(|_| INVALID)?
        .ok_or(INVALID)?;
    Ok(attr.value.into_owned())
}
fn semicircle(v: f64, limit: f64) -> Result<i64> {
    if v.abs() > limit {
        return Err(INVALID);
    }
    Ok((v * 2147483648. / 180.)
        .round()
        .clamp(i32::MIN as f64, i32::MAX as f64) as i64)
}
fn sport(v: &str) -> String {
    match v.to_ascii_lowercase().as_str() {
        "running" | "run" => "running",
        "walking" | "walk" => "walking",
        "biking" | "cycling" | "bike" => "cycling",
        _ => "other",
    }
    .into()
}
fn time(v: &str) -> Result<DateTime<FixedOffset>> {
    DateTime::parse_from_rfc3339(v).map_err(|_| "Track points require ISO timestamps with offsets")
}
#[derive(Default)]
struct Point {
    time: Option<DateTime<FixedOffset>>,
    lat: Option<i64>,
    lon: Option<i64>,
    alt: Option<f64>,
    hr: Option<i64>,
    distance: Option<f64>,
}
#[derive(Default)]
struct Lap {
    duration: Option<f64>,
    distance: Option<f64>,
    start: i64,
}
pub fn decode(bytes: &[u8], library_timezone: &str) -> Result<DecodedFit> {
    let timezone = library_timezone
        .parse::<chrono_tz::Tz>()
        .map_err(|_| "Unknown library timezone")?;
    let mut reader = Reader::from_reader(bytes);
    reader.config_mut().trim_text(true);
    let mut path = Vec::<String>::new();
    let mut points = Vec::<DecodedSample>::new();
    let mut point = None;
    let mut first = None;
    let mut laps = Vec::new();
    let mut lap = None;
    let mut kind = String::from("other");
    let mut tcx = false;
    let mut root = false;
    let mut tracks = 0;
    let mut segments = 0;
    loop {
        match reader.read_event().map_err(|_| INVALID)? {
            Event::Start(e) => {
                if path.len() >= 32 {
                    return Err(INVALID);
                }
                let name = e.local_name().as_ref().to_owned();
                if path.is_empty() {
                    if root || !matches!(name.as_str(), "gpx" | "TrainingCenterDatabase") {
                        return Err(INVALID);
                    }
                    tcx = name != "gpx";
                    root = true;
                }
                let parent = path.last().map(String::as_str);
                match (tcx, parent, name.as_str()) {
                    (false, Some("gpx"), "trk") => tracks += 1,
                    (false, Some("trk"), "trkseg") => segments += 1,
                    (true, Some("Activities"), "Activity") => {
                        tracks += 1;
                        kind = sport(&attribute(&e, "Sport")?);
                    }
                    (true, Some("Activity"), "Lap") => {
                        lap = Some(Lap {
                            start: time(&attribute(&e, "StartTime")?)?.timestamp(),
                            ..Default::default()
                        })
                    }
                    (false, Some("trkseg"), "trkpt") => {
                        point = Some(Point {
                            lat: Some(semicircle(number(&attribute(&e, "lat")?)?, 90.)?),
                            lon: Some(semicircle(number(&attribute(&e, "lon")?)?, 180.)?),
                            ..Default::default()
                        })
                    }
                    (true, Some("Track"), "Trackpoint") if lap.is_some() => {
                        point = Some(Point::default())
                    }
                    (_, _, "trkpt" | "Trackpoint" | "trk" | "Activity" | "Lap") => {
                        return Err(INVALID);
                    }
                    _ => {}
                }
                if tracks > 1 || segments > 1 {
                    return Err("Select a single continuous GPX track or TCX activity");
                }
                path.push(name);
            }
            Event::Text(e) => {
                let value = e.trim();
                let name = path.last().map(String::as_str).ok_or(INVALID)?;
                let parent = path.iter().rev().nth(1).map(String::as_str);
                if let Some(p) = point.as_mut() {
                    match (parent, name) {
                        (Some("trkpt"), "time") | (Some("Trackpoint"), "Time") => {
                            p.time = Some(time(value)?)
                        }
                        (Some("Position"), "LatitudeDegrees") => {
                            p.lat = Some(semicircle(number(value)?, 90.)?)
                        }
                        (Some("Position"), "LongitudeDegrees") => {
                            p.lon = Some(semicircle(number(value)?, 180.)?)
                        }
                        (_, "ele" | "AltitudeMeters") => p.alt = Some(number(value)?),
                        (Some("HeartRateBpm"), "Value") | (_, "hr") => {
                            p.hr = value.parse().ok().filter(|v| (1..=255).contains(v))
                        }
                        (Some("Trackpoint"), "DistanceMeters") => {
                            p.distance = Some(number(value)?).filter(|v| *v >= 0.)
                        }
                        _ => {}
                    }
                } else if parent == Some("Lap")
                    && let Some(l) = lap.as_mut()
                {
                    match name {
                        "TotalTimeSeconds" => l.duration = Some(number(value)?).filter(|v| *v > 0.),
                        "DistanceMeters" => l.distance = Some(number(value)?).filter(|v| *v >= 0.),
                        _ => {}
                    }
                } else if !tcx && parent == Some("trk") && name == "type" {
                    kind = sport(value)
                }
            }
            Event::End(_) => match path.pop().as_deref() {
                Some("trkpt" | "Trackpoint") => {
                    let p = point.take().ok_or(INVALID)?;
                    let t = p.time.ok_or("Every point needs a timestamp")?;
                    let stamp = t.timestamp();
                    if points.len() >= 200_000
                        || points.last().is_some_and(|s| s.timestamp_utc >= stamp)
                        || p.lat.is_some() != p.lon.is_some()
                    {
                        return Err(
                            "Use ordered, whole-second track points with complete coordinate pairs",
                        );
                    }
                    first.get_or_insert(t);
                    points.push(DecodedSample {
                        ordinal: points.len(),
                        timestamp_utc: stamp,
                        heart_rate_bpm: p.hr,
                        speed_mps: None,
                        raw_cadence: None,
                        altitude_m: p.alt,
                        position_lat_semicircles: p.lat,
                        position_long_semicircles: p.lon,
                        distance_m: p.distance,
                        step_length_mm: None,
                        raw_fields_json: "{}".into(),
                    });
                }
                Some("Lap") => {
                    let l = lap.take().ok_or(INVALID)?;
                    if l.distance.is_some_and(|x| x > 10_000_000.)
                        || l.duration.is_some_and(|x| x > 604800.)
                        || laps.len() >= 10000
                    {
                        return Err(INVALID);
                    }
                    laps.push(DecodedLap {
                        ordinal: laps.len(),
                        message_index: None,
                        start_time_utc: Some(l.start),
                        end_time_utc: None,
                        distance_m: l.distance,
                        timer_seconds: l.duration,
                        elapsed_seconds: None,
                        avg_speed_mps: None,
                        avg_heart_rate_bpm: None,
                        trigger: None,
                        raw_fields_json: "{}".into(),
                    });
                }
                None => return Err(INVALID),
                _ => {}
            },
            Event::Eof => break,
            Event::Empty(e)
                if matches!(
                    e.local_name().as_ref(),
                    "trkpt" | "Trackpoint" | "Lap" | "Activity" | "trk"
                ) =>
            {
                return Err(INVALID);
            }
            Event::DocType(_) => return Err(INVALID),
            _ => {}
        }
    }
    if !path.is_empty() || points.len() < 2 || tracks != 1 {
        return Err(INVALID);
    }
    let start = first.ok_or(INVALID)?;
    let start_time_utc = start.timestamp();
    let end_time_utc = points.last().ok_or(INVALID)?.timestamp_utc;
    if end_time_utc - start_time_utc > 604800 {
        return Err(INVALID);
    }
    // GPX and TCX normally record UTC, which says nothing about the runner's local day.
    let source_offset = Some(start.offset().local_minus_utc() / 60).filter(|minutes| *minutes != 0);
    let (local_date, local_date_source) =
        local_date(start_time_utc, source_offset, timezone, library_timezone)
            .map_err(|_| INVALID)?;
    let session = DecodedSession {
        ordinal: 0,
        message_index: None,
        start_time_utc,
        end_time_utc,
        local_date,
        local_date_source,
        sport: kind,
        sub_sport: None,
        distance_m: if tcx {
            laps.iter().map(|l| l.distance_m).sum()
        } else {
            None
        },
        timer_seconds: if tcx {
            laps.iter().map(|l| l.timer_seconds).sum()
        } else {
            None
        },
        elapsed_seconds: Some((end_time_utc - start_time_utc) as f64),
        moving_seconds: None,
        source_avg_speed_mps: None,
        avg_heart_rate_bpm: None,
        max_heart_rate_bpm: None,
        calories: None,
        total_ascent_m: None,
        total_descent_m: None,
        raw_avg_cadence: None,
        raw_max_cadence: None,
        raw_fields_json: "{}".into(),
        laps,
        samples: points,
        timer_events: vec![],
    };
    Ok(DecodedFit {
        bytes: bytes.len(),
        sha256: sha256(bytes),
        parser_version: if tcx { "tcx-1" } else { "gpx-1" }.into(),
        manufacturer: None,
        product_name: None,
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
    const GPX: &str = r#"<gpx><trk><type>walking</type><trkseg><trkpt lat="42" lon="-8"><time>2026-03-10T00:00:00+02:00</time><extensions><x:hr>120</x:hr></extensions></trkpt><trkpt lat="42.001" lon="-8"><time>2026-03-10T00:02:00+02:00</time></trkpt></trkseg></trk></gpx>"#;
    #[test]
    fn gpx_import_keeps_original_and_missing_timer() {
        let tmp = tempfile::tempdir().unwrap();
        let db = LibraryStorage::open(tmp.path(), "UTC").unwrap();
        let service = FitImportService::new(db.clone());
        let result = service.import_bytes("walk.gpx", GPX.as_bytes()).unwrap();
        let detail = db
            .activity_detail(&result.activity_ids[0])
            .unwrap()
            .unwrap();
        assert_eq!(detail.sample_count, 2);
        assert_eq!(detail.valid_position_count, 2);
        assert_eq!(detail.activity.sport, "walking");
        assert_eq!(detail.activity.local_date, "2026-03-10");
        assert_eq!(detail.activity.timer_seconds, None);
        assert_eq!(detail.activity.elapsed_seconds, Some(120.));
        assert_eq!(
            std::fs::read(
                db.originals_path()
                    .join(format!("{}.fit", detail.source.sha256))
            )
            .unwrap(),
            GPX.as_bytes()
        );
        assert_eq!(
            service
                .import_bytes("renamed.xml", GPX.as_bytes())
                .unwrap()
                .status,
            ImportFileStatus::ExactDuplicate
        );
    }
    #[test]
    fn tcx_laps_and_source_totals() {
        let text = r#"<TrainingCenterDatabase><Activities><Activity Sport="Running"><Lap StartTime="2026-04-04T00:00:00Z"><TotalTimeSeconds>57</TotalTimeSeconds><DistanceMeters>210</DistanceMeters><Track><Trackpoint><Time>2026-04-04T00:00:00Z</Time></Trackpoint><Trackpoint><Time>2026-04-04T00:01:00Z</Time><DistanceMeters>210</DistanceMeters></Trackpoint></Track></Lap></Activity></Activities></TrainingCenterDatabase>"#;
        let s = &decode(text.as_bytes(), "UTC").unwrap().sessions[0];
        assert_eq!(s.timer_seconds, Some(57.));
        assert_eq!(s.distance_m, Some(210.));
        assert_eq!(s.laps.len(), 1);
        assert_eq!(s.elapsed_seconds, Some(60.));
    }
    #[test]
    fn utc_timestamps_use_the_library_day_and_explicit_offsets_win() {
        use crate::import::fit::LocalDateSource;
        let utc = GPX
            .replace("2026-03-10T00:00:00+02:00", "2026-03-09T23:30:00Z")
            .replace("2026-03-10T00:02:00+02:00", "2026-03-09T23:32:00Z");
        for text in [utc.clone(), utc.replace('Z', "+00:00")] {
            let session = &decode(text.as_bytes(), "Europe/Madrid").unwrap().sessions[0];
            assert_eq!(session.local_date, "2026-03-10");
            assert_eq!(
                session.local_date_source,
                LocalDateSource::LibraryTimezone {
                    timezone: "Europe/Madrid".into()
                }
            );
        }
        let explicit = &decode(GPX.as_bytes(), "America/New_York").unwrap().sessions[0];
        assert_eq!(explicit.local_date, "2026-03-10");
        assert_eq!(
            explicit.local_date_source,
            LocalDateSource::FitOffset {
                offset_minutes: 120
            }
        );
    }
    #[test]
    fn incomplete_tracks_and_entities_are_rejected() {
        for bad in [
            GPX.replace("42.001", "92"),
            GPX.replace("00:02", "00:00"),
            GPX.replace("</gpx>", ""),
            format!("<!DOCTYPE gpx>{GPX}"),
            GPX.replace("</trkseg>", "</trkseg><trkseg></trkseg>"),
        ] {
            assert!(decode(bad.as_bytes(), "UTC").is_err());
        }
    }
}
