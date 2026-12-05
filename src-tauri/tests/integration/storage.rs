use corre_platano_lib::storage::{CURRENT_SCHEMA_VERSION, LibraryStorage};

#[test]
fn initializes_and_reopens_a_versioned_library() {
    let directory = tempfile::tempdir().expect("create test directory");

    let storage = LibraryStorage::open(directory.path(), "Europe/Madrid")
        .expect("initialize library storage");
    assert_eq!(
        storage.schema_version().expect("schema version"),
        CURRENT_SCHEMA_VERSION
    );
    assert_eq!(storage.dataset_revision().expect("dataset revision"), 0);
    drop(storage);

    let reopened =
        LibraryStorage::open(directory.path(), "America/New_York").expect("reopen library storage");
    assert_eq!(
        reopened.library_timezone().expect("library timezone"),
        "Europe/Madrid"
    );
    assert_eq!(reopened.dataset_revision().expect("dataset revision"), 0);
}
