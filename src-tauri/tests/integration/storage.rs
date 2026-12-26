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
#[test]
fn upgrades_an_existing_v11_calendar_without_guessing_days_from_notes() {
    let dir = tempfile::tempdir().unwrap();
    drop(LibraryStorage::open(dir.path(), "Europe/Madrid").unwrap());
    // Reconstruct v11 in this disposable library, retaining its original context row.
    let db = rusqlite::Connection::open(dir.path().join("library.sqlite3")).unwrap();
    db.execute_batch(
        "DROP TABLE planning_phases; DROP TABLE planning_days_off;
      DELETE FROM schema_migrations WHERE version>=12;
      PRAGMA user_version=11;
      UPDATE planning_context SET constraints_text='No Fridays',row_revision=3;",
    )
    .unwrap();
    drop(db);
    let upgraded = LibraryStorage::open(dir.path(), "Europe/Madrid").unwrap();
    assert_eq!(upgraded.schema_version().unwrap(), CURRENT_SCHEMA_VERSION);
    let context = upgraded.planning_context().unwrap();
    assert_eq!(context.constraints.as_deref(), Some("No Fridays"));
    assert_eq!(context.row_revision, 3);
    assert!(context.phases.is_empty());
    assert!(context.unavailable_weekdays.is_empty());
    assert_eq!(upgraded.calendar_revision().unwrap(), 0);
}
#[test]
fn adding_phase_ranges_preserves_a_v12_schedule() {
    let dir = tempfile::tempdir().unwrap();
    drop(LibraryStorage::open(dir.path(), "Europe/Madrid").unwrap());
    let db = rusqlite::Connection::open(dir.path().join("library.sqlite3")).unwrap();
    db.execute_batch(
        "DROP TABLE planning_phases;
         DELETE FROM schema_migrations WHERE version>=13;
         PRAGMA user_version=12;
         INSERT INTO planning_days_off VALUES(5);
         UPDATE planning_context SET key_dates_json='[\"2027-01-03 River\"]', row_revision=9;",
    )
    .unwrap();
    drop(db);
    let upgraded = LibraryStorage::open(dir.path(), "Europe/Madrid").unwrap();
    let context = upgraded.planning_context().unwrap();
    assert_eq!(context.unavailable_weekdays, [5]);
    assert_eq!(context.key_dates, ["2027-01-03 River"]);
    assert_eq!(context.row_revision, 9);
    assert!(context.phases.is_empty());
}
