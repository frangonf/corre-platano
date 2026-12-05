use corre_platano_lib::import::fit::{FitDecodeErrorCode, LocalDateSource, decode_fit};

use super::fixtures::{session_structural_fit, two_session_structural_fit};

const BASELINE_FIT: &[u8] = include_bytes!("../fixtures/synthetic-activity.fit");

#[test]
fn decodes_the_synthetic_activity_without_losing_source_facts() {
    // The generator defines a 40-minute, 6 km run with six equal laps.
    let decoded = decode_fit(BASELINE_FIT, "Europe/Madrid").expect("decode synthetic FIT");

    assert_eq!(decoded.bytes, 60_560);
    assert_eq!(
        decoded.sha256,
        "37cc3bf75f193c6135d2d950c177fa65b5b35d71298d7aa0b94547259c7a6d83"
    );
    assert_eq!(decoded.product_name.as_deref(), Some("Synthetic Runner"));
    assert_eq!(decoded.sessions.len(), 1);
    let session = &decoded.sessions[0];
    assert_eq!(session.ordinal, 0);
    assert_eq!(session.start_time_utc, 1_789_732_800);
    assert_eq!(session.end_time_utc, 1_789_735_200);
    assert_eq!(session.local_date, "2026-09-18");
    assert_eq!(
        session.local_date_source,
        LocalDateSource::FitOffset {
            offset_minutes: 120
        }
    );
    assert_eq!(session.sport, "running");
    assert_eq!(session.distance_m, Some(6_000.0));
    assert_eq!(session.timer_seconds, Some(2_400.0));
    assert_eq!(session.elapsed_seconds, Some(2_400.0));
    assert_eq!(session.moving_seconds, None);
    assert_eq!(session.source_avg_speed_mps, Some(2.5));
    assert_eq!(session.avg_heart_rate_bpm, Some(150));
    assert_eq!(session.raw_avg_cadence, Some(80));
    assert_eq!(session.laps.len(), 6);
    assert_eq!(session.samples.len(), 2_401);
    assert_eq!(session.timer_events.len(), 2);
    assert_eq!(
        session
            .samples
            .iter()
            .filter(|s| s.heart_rate_bpm.is_some())
            .count(),
        2_401
    );
    assert_eq!(
        session
            .samples
            .iter()
            .filter(|s| s.speed_mps.is_some())
            .count(),
        2_400
    );
    assert_eq!(
        session
            .samples
            .iter()
            .filter(|s| s.raw_cadence.is_some())
            .count(),
        2_401
    );
    assert_eq!(
        session
            .samples
            .iter()
            .filter(|s| s.altitude_m.is_some())
            .count(),
        2_401
    );
    assert_eq!(
        session
            .samples
            .iter()
            .filter(
                |s| s.position_lat_semicircles.is_some() && s.position_long_semicircles.is_some()
            )
            .count(),
        2_396
    );
    for lap in &session.laps {
        assert_eq!(lap.distance_m, Some(1_000.0));
        assert_eq!(lap.timer_seconds, Some(400.0));
        assert_eq!(lap.avg_speed_mps, Some(2.5));
        assert_eq!(lap.avg_heart_rate_bpm, Some(150));
    }
}

#[test]
fn decodes_synthetic_non_overlapping_sessions_and_preserves_missing_fields() {
    let bytes = two_session_structural_fit();

    let decoded = decode_fit(&bytes, "Europe/Madrid").expect("decode synthetic sessions");

    assert_eq!(decoded.sessions.len(), 2);
    assert_eq!(decoded.sessions[0].sport, "walking");
    assert_eq!(decoded.sessions[0].local_date, "2023-11-14");
    assert_eq!(
        decoded.sessions[0].local_date_source,
        LocalDateSource::LibraryTimezone {
            timezone: "Europe/Madrid".to_string()
        }
    );
    assert_eq!(decoded.sessions[0].distance_m, None);
    assert_eq!(decoded.sessions[0].avg_heart_rate_bpm, None);
    assert!(decoded.sessions[0].samples.is_empty());
    assert_eq!(decoded.sessions[1].ordinal, 1);
}

#[test]
fn rejects_overlapping_session_boundaries_as_ambiguous() {
    let bytes = session_structural_fit(&[
        (1_700_000_000, 1_700_000_200, 11),
        (1_700_000_100, 1_700_000_300, 1),
    ]);

    let error = decode_fit(&bytes, "Europe/Madrid").expect_err("reject overlap");

    assert_eq!(error.code(), FitDecodeErrorCode::InvalidStructure);
    assert!(error.to_string().contains("boundaries overlap"));
}

#[test]
fn categorizes_a_truncated_fit() {
    let truncated = &BASELINE_FIT[..BASELINE_FIT.len() - 12];

    let error = decode_fit(truncated, "Europe/Madrid").expect_err("reject truncation");

    assert_eq!(error.code(), FitDecodeErrorCode::Truncated);
}

#[test]
fn rejects_a_fit_with_an_invalid_crc() {
    let mut corrupted = BASELINE_FIT.to_vec();
    let last = corrupted.len() - 1;
    corrupted[last] ^= 0x01;

    let error = decode_fit(&corrupted, "Europe/Madrid").expect_err("reject invalid CRC");

    assert_eq!(error.code(), FitDecodeErrorCode::InvalidCrc);
}
