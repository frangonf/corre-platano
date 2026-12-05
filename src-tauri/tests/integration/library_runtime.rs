use corre_platano_lib::{
    import::originals::OriginalStore, library::LibraryRuntime, storage::LibraryStorage,
};

const BASELINE_FIT: &[u8] = include_bytes!("../fixtures/synthetic-activity.fit");

#[test]
fn adopts_s0_originals_once_into_the_durable_library() {
    let directory = tempfile::tempdir().expect("create test directory");
    OriginalStore::new(directory.path().join("originals"), 32 * 1024 * 1024)
        .retain(BASELINE_FIT)
        .expect("retain S0 original");
    let storage =
        LibraryStorage::open(directory.path(), "Europe/Madrid").expect("open library storage");
    let runtime = LibraryRuntime::open(storage.clone()).expect("open runtime");

    let adoption = runtime
        .enqueue_unindexed_originals()
        .expect("discover originals")
        .expect("adoption job");
    runtime
        .imports
        .run_job(adoption.id, |_| {})
        .expect("adopt original");

    assert_eq!(storage.list_activities().expect("list activities").len(), 1);
    assert!(
        runtime
            .enqueue_unindexed_originals()
            .expect("discover originals again")
            .is_none()
    );
}
