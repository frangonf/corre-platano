use crate::{library::LibraryRuntime, maps::RoutePoint};
use serde::Serialize;

// Geographic distances are used only for discovery and a visual comparison,
// never for training load, measured distance or records.
type Point = (f64, f64, f64, Option<f64>);
#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Track {
    id: String,
    date: String,
    sport: String,
    points: Vec<Point>,
    length: f64,
    matches: Vec<String>,
}
#[derive(Serialize)]
pub struct Atlas {
    tracks: Vec<Track>,
    examined: usize,
}
fn distance(a: Point, b: Point) -> f64 {
    let x = (b.0 - a.0).to_radians() * ((b.1 + a.1) * 0.5).to_radians().cos();
    let y = (b.1 - a.1).to_radians();
    x.hypot(y) * 6371000.
}
fn resample(points: &[RoutePoint]) -> Option<(Vec<Point>, f64)> {
    let points: Vec<_> = points
        .iter()
        .map(|p| {
            (
                p.longitude,
                p.latitude,
                p.elapsed_seconds,
                p.recorded_altitude_m,
            )
        })
        .collect();
    if points.len() < 10
        || points
            .windows(2)
            .any(|p| (p[1].0 - p[0].0).abs() > 180. || p[1].2 <= p[0].2)
    {
        return None;
    }
    let mut total = 0.;
    let mut lengths = vec![0.];
    for pair in points.windows(2) {
        let d = distance(pair[0], pair[1]);
        if !d.is_finite() || d > 500. {
            return None;
        }
        total += d;
        lengths.push(total);
    }
    if total < 200. {
        return None;
    }
    let mut result = vec![points[0]];
    for i in 1..100 {
        let target = total * f64::from(i) / 100.;
        let index = lengths.partition_point(|v| *v < target);
        let a = points[index - 1];
        let b = points[index];
        let step = (target - lengths[index - 1]) / (lengths[index] - lengths[index - 1]);
        result.push((
            a.0 + (b.0 - a.0) * step,
            a.1 + (b.1 - a.1) * step,
            a.2 + (b.2 - a.2) * step,
            a.3.zip(b.3).map(|(low, high)| low + (high - low) * step),
        ));
    }
    result.push(*points.last()?);
    Some((result, total))
}
fn similar(a: &Track, b: &Track) -> bool {
    if a.sport != b.sport || (a.length - b.length).abs() > a.length.min(b.length) * 0.08 {
        return false;
    }
    let limit = (a.length.min(b.length) * 0.025).clamp(20., 100.);
    let mut close = 0;
    for (&p, &q) in a.points.iter().zip(&b.points) {
        let d = distance(p, q);
        if d > limit * 2. {
            return false;
        }
        if d <= limit {
            close += 1;
        }
    }
    close >= 91
}
#[tauri::command]
pub async fn route_atlas(
    library: tauri::State<'_, LibraryRuntime>,
    sport: String,
) -> Result<Atlas, String> {
    let storage = library.storage.clone();
    tauri::async_runtime::spawn_blocking(move || {
        if !matches!(sport.as_str(), "running" | "walking") {
            return Err("Unsupported sport".into());
        }
        let mut examined = 0;
        let mut tracks: Vec<Track> = vec![];
        for item in storage
            .list_activities()
            .map_err(|e| e.to_string())?
            .into_iter()
            .filter(|a| a.sport == sport && a.duplicate_status == "clear")
            .take(40)
        {
            examined += 1;
            let Some(route) = storage
                .activity_route(&item.id, None)
                .map_err(|e| e.to_string())?
            else {
                continue;
            };
            if route.segments.len() != 1 || !route.gaps.is_empty() {
                continue;
            }
            if let Some((points, length)) = resample(&route.segments[0].points) {
                let mut t = Track {
                    id: item.id,
                    date: item.local_date,
                    sport: sport.clone(),
                    points,
                    length,
                    matches: vec![],
                };
                for old in &mut tracks {
                    if similar(&t, old) {
                        t.matches.push(old.id.clone());
                        old.matches.push(t.id.clone())
                    }
                }
                tracks.push(t);
            }
        }
        Ok(Atlas { tracks, examined })
    })
    .await
    .map_err(|e| e.to_string())?
}
#[derive(serde::Deserialize, Debug, Clone, Copy)]
#[serde(rename_all = "camelCase")]
pub enum Direction {
    Forward,
    Reverse,
    Return,
}
fn course(
    points: &[RoutePoint],
    start: usize,
    end: usize,
    direction: Direction,
) -> Result<String, String> {
    use std::fmt::Write as _;
    if end > 100 || start >= end {
        return Err("Invalid section".into());
    }
    let (samples, _) = resample(points).ok_or("Unsupported track")?;
    let a = samples[start];
    let b = samples[end];
    let mut path = vec![(a.0, a.1)];
    // Preserve every recorded bend inside the selected distance boundaries.
    path.extend(
        points
            .iter()
            .filter(|p| p.elapsed_seconds > a.2 && p.elapsed_seconds < b.2)
            .map(|p| (p.longitude, p.latitude)),
    );
    path.push((b.0, b.1));
    match direction {
        Direction::Forward => (),
        Direction::Reverse => path.reverse(),
        Direction::Return => {
            for i in (0..path.len() - 1).rev() {
                path.push(path[i]);
            }
        }
    }
    let mut xml = String::from(
        r#"<?xml version="1.0" encoding="UTF-8"?><gpx xmlns="http://www.topografix.com/GPX/1/1" version="1.1" creator="CorrePlatano"><trk><trkseg>"#,
    );
    for (lon, lat) in path {
        if !(-180.0..180.0).contains(&lon) || !(-90.0..=90.0).contains(&lat) {
            return Err("Invalid coordinate".into());
        }
        write!(xml, r#"<trkpt lat="{lat:.7}" lon="{lon:.7}"/>"#).map_err(|e| e.to_string())?;
    }
    xml.push_str("</trkseg></trk></gpx>");
    Ok(xml)
}

#[tauri::command]
pub async fn save_course(
    app: tauri::AppHandle,
    library: tauri::State<'_, LibraryRuntime>,
    activity_id: String,
    start: usize,
    end: usize,
    direction: Direction,
) -> Result<bool, String> {
    let storage = library.storage.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let route = storage
            .activity_route(&activity_id, None)
            .map_err(|e| e.to_string())?
            .ok_or("Missing activity")?;
        if route.segments.len() != 1 || !route.gaps.is_empty() {
            return Err("Interrupted route".into());
        }
        let xml = course(&route.segments[0].points, start, end, direction)?;
        crate::year::save_artifact(&app, "gpx", xml.as_bytes())
    })
    .await
    .map_err(|e| e.to_string())?
}
#[cfg(test)]
mod tests {
    use super::*;
    fn raw(offset: f64, n: i32) -> Vec<RoutePoint> {
        (0..=n)
            .map(|i| RoutePoint {
                elapsed_seconds: 600. * f64::from(i) / f64::from(n),
                latitude: 43. + offset,
                longitude: -8. + 0.02 * f64::from(i) / f64::from(n),
                recorded_speed_mps: None,
                recorded_altitude_m: Some(f64::from(i)),
                lap_ordinal: None,
            })
            .collect::<Vec<_>>()
    }
    #[test]
    fn course_trims_turns_and_excludes_metadata() {
        let path = raw(0., 100);
        let xml = course(&path, 10, 75, Direction::Return).unwrap();
        let coords: Vec<_> = xml
            .split("<trkpt ")
            .skip(1)
            .map(|x| x.split("/>").next().unwrap())
            .collect();
        assert_eq!(coords.first(), coords.last());
        assert!(!xml.contains("time") && !xml.contains("ele>"));
        assert!(coords.len() >= 129);
        assert!(course(&path, 80, 40, Direction::Forward).is_err());
        let reverse = course(&path, 10, 75, Direction::Reverse).unwrap();
        assert!(reverse.contains(&format!("<trkseg><trkpt {}", coords[coords.len() / 2])));
        assert!((resample(&path).unwrap().0[50].3.unwrap() - 50.).abs() < 0.01);
    }
    fn line(offset: f64, n: i32) -> Track {
        let (points, length) = resample(&raw(offset, n)).unwrap();
        Track {
            id: String::new(),
            date: String::new(),
            sport: "running".into(),
            points,
            length,
            matches: vec![],
        }
    }
    #[test]
    fn matches_geometry_not_sampling_rate() {
        let a = line(0., 100);
        let mut b = line(0.00005, 26);
        assert!(similar(&a, &b));
        assert!((b.points[50].2 - 300.).abs() < 0.1);
        b.points.reverse();
        assert!(!similar(&a, &b));
        assert!(!similar(&a, &line(0.005, 100)));
    }
}
