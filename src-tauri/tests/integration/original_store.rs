use std::io::Cursor;

use corre_platano_lib::import::originals::OriginalStore;

const BASELINE_FIT: &[u8] = include_bytes!("../fixtures/synthetic-activity.fit");
const BASELINE_SHA256: &str = "37cc3bf75f193c6135d2d950c177fa65b5b35d71298d7aa0b94547259c7a6d83";

#[test]
fn retains_the_baseline_fit_by_its_sha256_identity() {
    let directory = tempfile::tempdir().expect("create test directory");
    let store = OriginalStore::new(directory.path(), 32 * 1024 * 1024);

    let retained = store.retain(BASELINE_FIT).expect("retain baseline FIT");

    assert_eq!(retained.sha256, BASELINE_SHA256);
    assert_eq!(retained.bytes, 60_560);
    assert_eq!(retained.storage_name, format!("{BASELINE_SHA256}.fit"));
    assert!(!retained.duplicate);
    assert_eq!(
        std::fs::read(directory.path().join(&retained.storage_name)).expect("read retained FIT"),
        BASELINE_FIT
    );
}

#[test]
fn reports_an_exact_reimport_without_rewriting_the_original() {
    let directory = tempfile::tempdir().expect("create test directory");
    let store = OriginalStore::new(directory.path(), 32 * 1024 * 1024);
    store.retain(BASELINE_FIT).expect("retain baseline FIT");
    let original_path = directory.path().join(format!("{BASELINE_SHA256}.fit"));
    let first_modified = std::fs::metadata(&original_path)
        .expect("read retained metadata")
        .modified()
        .expect("read retained modification time");

    let retained = store.retain(BASELINE_FIT).expect("reimport baseline FIT");

    assert!(retained.duplicate);
    assert_eq!(
        std::fs::metadata(original_path)
            .expect("read retained metadata")
            .modified()
            .expect("read retained modification time"),
        first_modified
    );
}

#[test]
fn rejects_non_fit_content_without_retaining_a_file() {
    let directory = tempfile::tempdir().expect("create test directory");
    let store = OriginalStore::new(directory.path(), 32 * 1024 * 1024);

    let error = store
        .retain(b"this is not a FIT file")
        .expect_err("reject non-FIT content");

    assert_eq!(error.kind(), std::io::ErrorKind::InvalidData);
    assert_eq!(
        std::fs::read_dir(directory.path())
            .expect("read test directory")
            .count(),
        0
    );
}

#[test]
fn rejects_a_truncated_fit_before_creating_the_original() {
    let directory = tempfile::tempdir().expect("create test directory");
    let store = OriginalStore::new(directory.path(), 32 * 1024 * 1024);

    let error = store
        .retain(&BASELINE_FIT[..BASELINE_FIT.len() - 1])
        .expect_err("reject truncated FIT");

    assert_eq!(error.kind(), std::io::ErrorKind::InvalidData);
    assert_eq!(
        std::fs::read_dir(directory.path())
            .expect("read test directory")
            .count(),
        0
    );
}

#[test]
fn rejects_a_fit_above_the_configured_input_limit() {
    let directory = tempfile::tempdir().expect("create test directory");
    let store = OriginalStore::new(directory.path(), 12);
    let mut input = Cursor::new(vec![0; 1_024]);

    let error = store
        .retain_reader(&mut input)
        .expect_err("reject oversized FIT");

    assert_eq!(input.position(), 13);
    assert_eq!(error.kind(), std::io::ErrorKind::InvalidInput);
    assert_eq!(
        std::fs::read_dir(directory.path())
            .expect("read test directory")
            .count(),
        0
    );
}
