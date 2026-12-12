//! Synthetic FIT boundary cases and opt-in host measurements for CP-16.
use super::fixtures::{fit_file, session_structural_fit};
use corre_platano_lib::{
    import::{fit::decode_fit, service::FitImportService},
    metrics::report::activity_metrics,
    storage::LibraryStorage,
};
use std::time::{Duration, Instant};

const START: u32 = 1_700_000_000;
const FIT_EPOCH: u32 = 631_065_600;

/// A synthetic run with a custom record field. Times are offsets from the start.
/// No bytes, IDs or coordinates are sourced from an athlete.
fn trace(start: u32, offsets: impl Iterator<Item = u32>) -> Vec<u8> {
    let start = start - FIT_EPOCH;
    let mut data = vec![
        // field_description (206): developer index, number, uint8 type, name.
        0x40, 0, 0, 206, 0, 4, 0, 1, 2, 1, 1, 2, 2, 1, 2, 3, 7, 7, 0, 0, 1, 2,
    ];
    data.extend_from_slice(b"effort\0");
    data.extend_from_slice(&[
        // record (20): timestamp, HR, speed, distance, lat/lon and developer field.
        0x61, 0, 0, 20, 0, 6, 253, 4, 0x86, 3, 1, 2, 6, 2, 0x84, 5, 4, 0x86, 0, 4, 0x85, 1, 4, 0x85,
        1, 1, 1, 0,
    ]);
    let mut duration = 0;
    for t in offsets {
        data.push(1);
        data.extend_from_slice(&(start + t).to_le_bytes());
        data.push(140 + (t % 20) as u8);
        data.extend_from_slice(&2_500u16.to_le_bytes());
        data.extend_from_slice(&(250 * t).to_le_bytes());
        data.extend_from_slice(&(510_000_000 + t * 225).to_le_bytes());
        data.extend_from_slice(&(-90_000_000i32).to_le_bytes());
        data.push(7);
        duration = t;
    }
    data.extend_from_slice(&[
        // session (18): end, start, running, elapsed time, timer time, distance.
        0x42, 0, 0, 18, 0, 6, 253, 4, 0x86, 2, 4, 0x86, 5, 1, 0, 7, 4, 0x86, 8, 4, 0x86, 9, 4, 0x86,
        2,
    ]);
    data.extend_from_slice(&(start + duration).to_le_bytes());
    data.extend_from_slice(&start.to_le_bytes());
    data.push(1);
    for value in [duration * 1000, duration * 1000, duration * 250] {
        data.extend_from_slice(&value.to_le_bytes());
    }
    fit_file(&data)
}

#[test]
fn irregular_developer_records_retain_source_values_and_original_bytes() {
    let offsets = [0, 1, 4, 5, 23, 60, 61];
    let bytes = trace(START, offsets.into_iter());
    let decoded = decode_fit(&bytes, "UTC").unwrap();
    let session = &decoded.sessions[0];
    assert_eq!(session.samples.len(), offsets.len());
    assert!(session.timer_events.is_empty());
    for (sample, t) in session.samples.iter().zip(offsets) {
        assert_eq!(sample.timestamp_utc, i64::from(START + t));
        assert_eq!(sample.heart_rate_bpm, Some(i64::from(140 + t % 20)));
        assert_eq!(sample.speed_mps, Some(2.5));
        let raw: serde_json::Value = serde_json::from_str(&sample.raw_fields_json).unwrap();
        let effort = raw["fields"]
            .as_array()
            .unwrap()
            .iter()
            .find(|field| field["name"] == "effort")
            .unwrap();
        assert_eq!(effort["developer_data_index"], 0);
        assert_eq!(effort["value"], 7);
    }
    let dir = tempfile::tempdir().unwrap();
    let storage = LibraryStorage::open(dir.path(), "UTC").unwrap();
    let import = FitImportService::new(storage.clone())
        .import_bytes("custom.fit", &bytes)
        .unwrap();
    let data = storage
        .session_metric_data(&import.activity_ids[0], None)
        .unwrap()
        .unwrap();
    assert_eq!(data.samples.len(), offsets.len());
    assert_eq!(
        std::fs::read(
            storage
                .originals_path()
                .join(format!("{}.fit", decoded.sha256))
        )
        .unwrap(),
        bytes
    );
}

fn workouts() -> impl Iterator<Item = (u32, Vec<u8>)> {
    (0..42).map(|day| {
        let seconds = match day {
            0..20 => 1200 + day * 120,
            20..40 => 3600,
            40 => 7200,
            _ => 43200,
        };
        let bytes = trace(START + 86400 * day, 0..=seconds);
        (seconds, bytes)
    })
}

fn history() -> Vec<u8> {
    // Populate list rows without pretending all 1,000 sessions have full traces.
    let sessions: Vec<_> = (1..=958)
        .map(|day| {
            let start = START - day * 86400;
            (start, start + 1800, 1)
        })
        .rev()
        .collect();
    session_structural_fit(&sessions)
}

#[test]
#[ignore = "generate a synthetic workload for manual device measurements"]
fn device_benchmark_files() {
    let cache = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .unwrap()
        .join(".cache");
    std::fs::create_dir_all(&cache).unwrap();
    let dir = tempfile::Builder::new()
        .prefix("benchmark-")
        .tempdir_in(cache)
        .unwrap();
    for (day, (seconds, bytes)) in workouts().enumerate() {
        std::fs::write(dir.path().join(format!("{day:02}-{seconds}s.fit")), bytes).unwrap();
    }
    std::fs::write(dir.path().join("history.fit"), history()).unwrap();
    println!(
        "Synthetic device workload saved to {}",
        dir.keep().display()
    );
}

fn report(label: &str, mut times: Vec<Duration>) {
    times.sort_unstable();
    let p95 = times[(times.len() * 95).div_ceil(100) - 1];
    println!("{label} n={} p95={p95:.2?}", times.len());
}

fn measure<T>(label: &str, mut operation: impl FnMut() -> T) {
    report(
        label,
        (0..20)
            .map(|_| {
                let start = Instant::now();
                let value = operation();
                let elapsed = start.elapsed();
                std::hint::black_box(value);
                elapsed
            })
            .collect(),
    );
}

#[test]
#[ignore = "opt-in host benchmark, run mise run bench:library"]
fn synthetic_library_benchmark() {
    let dir = tempfile::tempdir().unwrap();
    let storage = LibraryStorage::open(dir.path(), "UTC").unwrap();
    let importer = FitImportService::new(storage.clone());
    let db_bytes = || storage.database_path().metadata().unwrap().len();
    let initial = db_bytes();
    let mut imports = vec![];
    let mut ids = vec![];
    for (day, (seconds, bytes)) in workouts().enumerate() {
        let start = Instant::now();
        let result = importer.import_bytes("synthetic.fit", &bytes).unwrap();
        let elapsed = start.elapsed();
        ids.push(result.activity_ids[0].clone());
        if seconds == 3600 {
            imports.push(elapsed);
        } else if seconds > 3600 {
            println!("import {seconds}s elapsed={elapsed:.2?}");
        }
        if day == 39 {
            println!(
                "database growth for 40 workouts={} bytes",
                db_bytes() - initial
            );
        }
    }
    report("one-hour import", imports);
    importer.import_bytes("history.fit", &history()).unwrap();
    assert_eq!(storage.list_activities().unwrap().len(), 1000);
    println!("database with 1,000 sessions={} bytes", db_bytes());
    let runtime = corre_platano_lib::library::LibraryRuntime::open(storage.clone()).unwrap();
    // Reproduce the former per-file lookup cost on exactly the same synthetic library.
    let hashes: Vec<_> = std::fs::read_dir(storage.originals_path())
        .unwrap()
        .map(|entry| {
            entry
                .unwrap()
                .file_name()
                .to_str()
                .unwrap()
                .trim_end_matches(".fit")
                .to_owned()
        })
        .collect();
    println!("original files={}", hashes.len());
    measure("startup per-file lookups", || {
        for hash in &hashes {
            assert!(storage.has_original(hash).unwrap());
        }
    });
    measure("startup indexed scan", || {
        assert!(runtime.enqueue_unindexed_originals().unwrap().is_none());
    });
    measure("list", || storage.list_activities().unwrap());
    measure("one-hour summary + metrics", || {
        let detail = storage.activity_detail(&ids[39]).unwrap().unwrap();
        let data = storage
            .session_metric_data(&ids[39], None)
            .unwrap()
            .unwrap();
        (detail, activity_metrics(&data))
    });
    for (index, label) in [(40, "two-hour chart"), (41, "12-hour chart")] {
        measure(label, || {
            storage
                .activity_chart_data(&ids[index], 2400)
                .unwrap()
                .unwrap()
        });
    }
    measure("two-hour route", || {
        storage.activity_route(&ids[40], None).unwrap().unwrap()
    });
    for _ in 0..20 {
        storage
            .create_coach_conversation(Some("Synthetic"))
            .unwrap();
    }
    measure("20 local conversations", || {
        storage.list_coach_conversations().unwrap()
    });
}
