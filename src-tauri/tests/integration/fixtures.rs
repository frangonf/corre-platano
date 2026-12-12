pub fn two_session_structural_fit() -> Vec<u8> {
    session_structural_fit(&[
        (1_700_000_000, 1_700_000_100, 11),
        (1_700_000_200, 1_700_000_300, 1),
    ])
}

pub fn session_structural_fit(sessions: &[(u32, u32, u8)]) -> Vec<u8> {
    const FIT_EPOCH_UNIX: u32 = 631_065_600;
    let mut data = vec![
        0x40, // definition header, local message 0
        0x00, // reserved
        0x00, // little endian
        18, 0, // session global message
        3, // three fields
        253, 4, 0x86, // timestamp: uint32
        2, 4, 0x86, // start_time: uint32
        5, 1, 0x00, // sport: enum
    ];
    for &(start_unix, end_unix, sport) in sessions {
        data.push(0x00);
        data.extend_from_slice(&(end_unix - FIT_EPOCH_UNIX).to_le_bytes());
        data.extend_from_slice(&(start_unix - FIT_EPOCH_UNIX).to_le_bytes());
        data.push(sport);
    }

    fit_file(&data)
}

pub fn fit_file(data: &[u8]) -> Vec<u8> {
    let mut bytes = vec![14, 0x20, 0, 0];
    bytes.extend_from_slice(&(data.len() as u32).to_le_bytes());
    bytes.extend_from_slice(b".FIT");
    let header_crc = fit_crc(&bytes);
    bytes.extend_from_slice(&header_crc.to_le_bytes());
    bytes.extend_from_slice(data);
    let file_crc = fit_crc(&bytes);
    bytes.extend_from_slice(&file_crc.to_le_bytes());
    bytes
}

pub fn fit_crc(bytes: &[u8]) -> u16 {
    const TABLE: [u16; 16] = [
        0x0000, 0xCC01, 0xD801, 0x1400, 0xF001, 0x3C00, 0x2800, 0xE401, 0xA001, 0x6C00, 0x7800,
        0xB401, 0x5000, 0x9C01, 0x8801, 0x4400,
    ];
    bytes.iter().fold(0, |crc, byte| {
        let mut next = (crc >> 4) & 0x0FFF;
        next ^= TABLE[(crc & 0xF) as usize] ^ TABLE[(byte & 0xF) as usize];
        let low = next;
        next = (next >> 4) & 0x0FFF;
        next ^ TABLE[(low & 0xF) as usize] ^ TABLE[((byte >> 4) & 0xF) as usize]
    })
}

/// 40 minutes running, a pending second recording, and a 30-minute walk.
/// The walk has an explicit zero effort and no distance. The run is unrated.
pub fn mixed_journal(storage: &corre_platano_lib::storage::LibraryStorage) -> String {
    use corre_platano_lib::{import::service::FitImportService, planner::NewManualActivity};

    let importer = FitImportService::new(storage.clone());
    let run = importer
        .import_bytes(
            "run.fit",
            include_bytes!("../fixtures/synthetic-activity.fit"),
        )
        .unwrap();
    importer
        .import_bytes(
            "second.fit",
            include_bytes!("../fixtures/synthetic-alternative.fit"),
        )
        .unwrap();
    assert_eq!(
        storage.list_semantic_duplicate_candidates().unwrap().len(),
        1
    );
    storage
        .create_manual_activity(
            &NewManualActivity {
                local_date: "2026-09-17".into(),
                local_time: Some("12:00".into()),
                sport: "walking".into(),
                duration_seconds: 1800.,
                distance_m: None,
                session_rpe: Some(0),
                note: Some("private walk note".into()),
                shoe_id: None,
                plan_id: None,
                expected_plan_revision: None,
            },
            storage.calendar_revision().unwrap(),
            "walk",
        )
        .unwrap();
    run.activity_ids[0].clone()
}
