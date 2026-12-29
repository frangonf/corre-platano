pub mod activities;
pub mod metrics;

pub use activities::{
    ActivityDetail, ActivityLap, ActivityListItem, ActivitySource, AnnotationUpdate,
    DuplicateResolution, RecentActivitySportSummary, RecentActivitySummary,
    SemanticDuplicateCandidate,
};

use std::{
    collections::HashMap,
    fmt, fs,
    path::{Path, PathBuf},
    sync::{Arc, Mutex, MutexGuard, OnceLock, RwLock, RwLockReadGuard, RwLockWriteGuard, Weak},
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use rusqlite::{Connection, OpenFlags, OptionalExtension as _, params};
use sha2::{Digest as _, Sha256};

pub const CURRENT_SCHEMA_VERSION: i64 = 17;
const APPLICATION_ID: i64 = 0x4350_4C54;
const MIGRATION_1: &str = include_str!("../../migrations/0001_s1_library.sql");
const MIGRATION_2: &str = include_str!("../../migrations/0002_s2_metrics.sql");
const MIGRATION_3: &str = include_str!("../../migrations/0003_s4_goals.sql");
const MIGRATION_4: &str = include_str!("../../migrations/0004_s4_shoes.sql");
const MIGRATION_5: &str = include_str!("../../migrations/0005_s4_activity_removals.sql");
const MIGRATION_6: &str = include_str!("../../migrations/0006_s4_comparisons.sql");
const MIGRATION_7: &str = include_str!("../../migrations/0007_s5_planner.sql");
const MIGRATION_8: &str = include_str!("../../migrations/0008_s7_coach.sql");
const MIGRATION_9: &str = include_str!("../../migrations/0009_coach_verified_lineage.sql");
const MIGRATION_10: &str = include_str!("../../migrations/0010_coach_plan_lineage.sql");
const MIGRATION_11: &str = include_str!("../../migrations/0011_legacy_coach_provenance.sql");
const MIGRATION_17: &str = include_str!("../../migrations/0017_health_connect_saves.sql");
const MIGRATION_16: &str = include_str!("../../migrations/0016_recovery.sql");
const MIGRATION_15: &str = include_str!("../../migrations/0015_method_seeds.sql");
const MIGRATION_14: &str = include_str!("../../migrations/0014_execution.sql");
const MIGRATION_13: &str = include_str!("../../migrations/0013_planning_phases.sql");
const MIGRATION_12: &str = include_str!("../../migrations/0012_planning_days_off.sql");

#[derive(Clone, Copy, Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DatasetRevisionEvent {
    pub dataset_revision: i64,
}

#[derive(Clone, Debug)]
pub struct StorageError {
    message: String,
}

impl StorageError {
    pub(crate) fn new(message: impl Into<String>) -> Self {
        Self {
            message: message.into(),
        }
    }
}

impl fmt::Display for StorageError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str(&self.message)
    }
}

impl std::error::Error for StorageError {}

impl From<std::io::Error> for StorageError {
    fn from(error: std::io::Error) -> Self {
        Self::new(error.to_string())
    }
}

impl From<rusqlite::Error> for StorageError {
    fn from(error: rusqlite::Error) -> Self {
        Self::new(error.to_string())
    }
}

#[derive(Debug)]
struct WorkspaceLock {
    _file: fs::File,
    mutation_gate: Mutex<()>,
    connections: RwLock<()>,
}

static OPEN_WORKSPACES: OnceLock<Mutex<HashMap<PathBuf, Weak<WorkspaceLock>>>> = OnceLock::new();

#[derive(Clone, Debug)]
pub struct LibraryStorage {
    root: PathBuf,
    database_path: PathBuf,
    originals_path: PathBuf,
    staging_path: PathBuf,
    workspace_lock: Arc<WorkspaceLock>,
}

// A still-open SQLite connection may write WAL sidecars on close. Drop the
// connection before releasing the lease, including on early returns.
pub(crate) struct WorkspaceConnection<'a> {
    connection: Connection,
    _lease: RwLockReadGuard<'a, ()>,
}
impl std::ops::Deref for WorkspaceConnection<'_> {
    type Target = Connection;
    fn deref(&self) -> &Connection {
        &self.connection
    }
}
impl std::ops::DerefMut for WorkspaceConnection<'_> {
    fn deref_mut(&mut self) -> &mut Connection {
        &mut self.connection
    }
}

impl LibraryStorage {
    pub fn open(root: &Path, initial_timezone: &str) -> Result<Self, StorageError> {
        initial_timezone.parse::<chrono_tz::Tz>().map_err(|_| {
            StorageError::new(format!("unknown library timezone: {initial_timezone}"))
        })?;
        fs::create_dir_all(root)?;
        let root = fs::canonicalize(root)?;
        let mut open = OPEN_WORKSPACES
            .get_or_init(Default::default)
            .lock()
            .map_err(|_| StorageError::new("workspace registry lock is poisoned"))?;
        if let Some(workspace_lock) = open.get(&root).and_then(Weak::upgrade) {
            ensure_workspace_ready(&root)?;
            return Ok(Self::from_root(root, workspace_lock));
        }
        let file = fs::OpenOptions::new()
            .read(true)
            .write(true)
            .create(true)
            .truncate(false)
            .open(root.join(".workspace.lock"))?;
        file.try_lock().map_err(|error| {
            StorageError::new(format!(
                "workspace is already open or cannot be locked: {error}"
            ))
        })?;
        let workspace_lock = Arc::new(WorkspaceLock {
            _file: file,
            mutation_gate: Mutex::new(()),
            connections: RwLock::new(()),
        });
        validate_recovery_paths(&root)?;
        crate::backup::recover_workspace(&root)
            .map_err(|error| StorageError::new(error.to_string()))?;
        ensure_workspace_ready(&root)?;
        crate::commands::backup::cleanup_abandoned_staging(&root)?;
        let storage = Self::from_root(root.clone(), workspace_lock.clone());
        fs::create_dir_all(&storage.originals_path)?;
        fs::create_dir_all(&storage.staging_path)?;
        let mut connection = storage.open_connection(true)?;
        storage.migrate(&mut connection, initial_timezone)?;
        open.insert(root, Arc::downgrade(&workspace_lock));
        Ok(storage)
    }

    fn from_root(root: PathBuf, workspace_lock: Arc<WorkspaceLock>) -> Self {
        Self {
            database_path: root.join("library.sqlite3"),
            originals_path: root.join("originals"),
            staging_path: root.join("import-staging"),
            root,
            workspace_lock,
        }
    }

    pub fn schema_version(&self) -> Result<i64, StorageError> {
        Ok(self
            .connection()?
            .pragma_query_value(None, "user_version", |row| row.get(0))?)
    }

    pub fn has_original(&self, sha256: &str) -> Result<bool, StorageError> {
        Ok(self.connection()?.query_row(
            "SELECT EXISTS(SELECT 1 FROM original_files WHERE sha256 = ?1)",
            [sha256],
            |row| row.get(0),
        )?)
    }

    pub fn dataset_revision(&self) -> Result<i64, StorageError> {
        Ok(self.connection()?.query_row(
            "SELECT dataset_revision FROM workspace_state WHERE singleton = 1",
            [],
            |row| row.get(0),
        )?)
    }

    pub fn library_timezone(&self) -> Result<String, StorageError> {
        Ok(self.connection()?.query_row(
            "SELECT library_timezone FROM workspace_state WHERE singleton = 1",
            [],
            |row| row.get(0),
        )?)
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    pub fn database_path(&self) -> &Path {
        &self.database_path
    }

    pub fn originals_path(&self) -> &Path {
        &self.originals_path
    }

    pub fn staging_path(&self) -> &Path {
        &self.staging_path
    }

    pub(crate) fn mutation_guard(&self) -> Result<MutexGuard<'_, ()>, StorageError> {
        let guard = self
            .workspace_lock
            .mutation_gate
            .lock()
            .map_err(|_| StorageError::new("library mutation lock is poisoned"))?;
        ensure_workspace_ready(&self.root)?;
        Ok(guard)
    }

    pub(crate) fn recovery_guard(&self) -> Result<MutexGuard<'_, ()>, StorageError> {
        let guard = self
            .workspace_lock
            .mutation_gate
            .lock()
            .map_err(|_| StorageError::new("library mutation lock is poisoned"))?;
        let _exclusive = self.exclusive_connections()?;
        validate_recovery_paths(&self.root)?;
        crate::backup::recover_workspace(&self.root)
            .map_err(|error| StorageError::new(error.to_string()))?;
        ensure_workspace_ready(&self.root)?;
        Ok(guard)
    }

    pub(crate) fn recover_pending_restore(&self) -> Result<(), StorageError> {
        drop(self.recovery_guard()?);
        Ok(())
    }

    pub(crate) fn connection(&self) -> Result<WorkspaceConnection<'_>, StorageError> {
        let lease = self
            .workspace_lock
            .connections
            .try_read()
            .map_err(|_| StorageError::new("workspace replacement in progress"))?;
        ensure_workspace_ready(&self.root)?;
        Ok(WorkspaceConnection {
            connection: self.open_connection(false)?,
            _lease: lease,
        })
    }

    fn exclusive_connections(&self) -> Result<RwLockWriteGuard<'_, ()>, StorageError> {
        self.workspace_lock
            .connections
            .try_write()
            .map_err(|_| StorageError::new("cannot restore while the database is in use"))
    }

    pub(crate) fn checkpoint_for_replacement(
        &self,
    ) -> Result<RwLockWriteGuard<'_, ()>, StorageError> {
        let lease = self.exclusive_connections()?;
        ensure_workspace_ready(&self.root)?;
        let connection = self.open_connection(false)?;
        let busy: i64 =
            connection.query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |row| row.get(0))?;
        if busy != 0 {
            return Err(StorageError::new(
                "cannot restore while the database is in use",
            ));
        }
        Ok(lease)
    }

    fn open_connection(&self, create: bool) -> Result<Connection, StorageError> {
        let mut flags = OpenFlags::default();
        if !create {
            flags.remove(OpenFlags::SQLITE_OPEN_CREATE);
        }
        let connection = Connection::open_with_flags(&self.database_path, flags)?;
        connection.busy_timeout(Duration::from_secs(5))?;
        connection.pragma_update(None, "foreign_keys", true)?;
        connection.pragma_update(None, "journal_mode", "WAL")?;
        connection.pragma_update(None, "synchronous", "FULL")?;
        Ok(connection)
    }

    fn validate_history(connection: &Connection, through: i64) -> Result<(), StorageError> {
        for version in 1..=through {
            let checksum: Option<String> = connection
                .query_row(
                    "SELECT checksum FROM schema_migrations WHERE version = ?1",
                    [version],
                    |row| row.get(0),
                )
                .optional()?;
            let expected = match version {
                1 => sha256(MIGRATION_1.as_bytes()),
                2 => sha256(MIGRATION_2.as_bytes()),
                3 => sha256(MIGRATION_3.as_bytes()),
                4 => sha256(MIGRATION_4.as_bytes()),
                5 => sha256(MIGRATION_5.as_bytes()),
                6 => sha256(MIGRATION_6.as_bytes()),
                7 => sha256(MIGRATION_7.as_bytes()),
                8 => sha256(MIGRATION_8.as_bytes()),
                9 => sha256(MIGRATION_9.as_bytes()),
                10 => sha256(MIGRATION_10.as_bytes()),
                11 => sha256(MIGRATION_11.as_bytes()),
                12 => sha256(MIGRATION_12.as_bytes()),
                13 => sha256(MIGRATION_13.as_bytes()),
                14 => sha256(MIGRATION_14.as_bytes()),
                15 => sha256(MIGRATION_15.as_bytes()),
                16 => sha256(MIGRATION_16.as_bytes()),
                _ => sha256(MIGRATION_17.as_bytes()),
            };
            if checksum.as_deref() != Some(&expected) {
                return Err(StorageError::new("database migration checksum mismatch"));
            }
        }
        Ok(())
    }

    fn migrate(
        &self,
        connection: &mut Connection,
        initial_timezone: &str,
    ) -> Result<(), StorageError> {
        let application_id: i64 =
            connection.pragma_query_value(None, "application_id", |row| row.get(0))?;
        if application_id != 0 && application_id != APPLICATION_ID {
            return Err(StorageError::new("database belongs to another application"));
        }

        let version: i64 = connection.pragma_query_value(None, "user_version", |row| row.get(0))?;
        if version > CURRENT_SCHEMA_VERSION {
            return Err(StorageError::new(format!(
                "database schema {version} is newer than supported schema {CURRENT_SCHEMA_VERSION}"
            )));
        }
        Self::validate_history(connection, version)?;
        connection.pragma_update(None, "application_id", APPLICATION_ID)?;
        if version == 0 {
            let transaction = connection.transaction()?;
            transaction.execute_batch(MIGRATION_1)?;
            let now = now_utc();
            transaction.execute(
                "INSERT INTO schema_migrations(version, name, checksum, applied_at_utc) VALUES(1, 's1_library', ?1, ?2)",
                params![sha256(MIGRATION_1.as_bytes()), now],
            )?;
            transaction.execute(
                "INSERT INTO workspace_state(singleton, dataset_revision, library_timezone, created_at_utc, updated_at_utc) VALUES(1, 0, ?1, ?2, ?2)",
                params![initial_timezone, now],
            )?;
            transaction.pragma_update(None, "user_version", 1)?;
            transaction.commit()?;
        }
        if version <= 1 {
            let transaction = connection.transaction()?;
            transaction.execute_batch(MIGRATION_2)?;
            transaction.execute(
                "INSERT INTO schema_migrations(version, name, checksum, applied_at_utc) VALUES(2, 's2_metrics', ?1, ?2)",
                params![sha256(MIGRATION_2.as_bytes()), now_utc()],
            )?;
            transaction.pragma_update(None, "user_version", 2)?;
            transaction.commit()?;
        }
        if version <= 2 {
            let transaction = connection.transaction()?;
            transaction.execute_batch(MIGRATION_3)?;
            transaction.execute(
                "INSERT INTO schema_migrations(version, name, checksum, applied_at_utc) VALUES(3, 's4_goals', ?1, ?2)",
                params![sha256(MIGRATION_3.as_bytes()), now_utc()],
            )?;
            transaction.pragma_update(None, "user_version", 3)?;
            transaction.commit()?;
        }

        if version <= 3 {
            let transaction = connection.transaction()?;
            transaction.execute_batch(MIGRATION_4)?;
            transaction.execute(
                "INSERT INTO schema_migrations(version, name, checksum, applied_at_utc) VALUES(4, 's4_shoes', ?1, ?2)",
                params![sha256(MIGRATION_4.as_bytes()), now_utc()],
            )?;
            transaction.pragma_update(None, "user_version", 4)?;
            transaction.commit()?;
        }

        if version <= 4 {
            let transaction = connection.transaction()?;
            transaction.execute_batch(MIGRATION_5)?;
            transaction.execute(
                "INSERT INTO schema_migrations(version, name, checksum, applied_at_utc) VALUES(5, 's4_activity_removals', ?1, ?2)",
                params![sha256(MIGRATION_5.as_bytes()), now_utc()],
            )?;
            transaction.pragma_update(None, "user_version", 5)?;
            transaction.commit()?;
        }

        if version <= 5 {
            let transaction = connection.transaction()?;
            transaction.execute_batch(MIGRATION_6)?;
            transaction.execute(
                "INSERT INTO schema_migrations(version, name, checksum, applied_at_utc) VALUES(6, 's4_comparisons', ?1, ?2)",
                params![sha256(MIGRATION_6.as_bytes()), now_utc()],
            )?;
            transaction.pragma_update(None, "user_version", 6)?;
            transaction.commit()?;
        }

        if version <= 6 {
            let transaction = connection.transaction()?;
            transaction.execute_batch(MIGRATION_7)?;
            transaction.execute(
                "INSERT INTO schema_migrations(version, name, checksum, applied_at_utc) VALUES(7, 's5_planner', ?1, ?2)",
                params![sha256(MIGRATION_7.as_bytes()), now_utc()],
            )?;
            transaction.pragma_update(None, "user_version", 7)?;
            transaction.commit()?;
        }

        if version <= 7 {
            let transaction = connection.transaction()?;
            transaction.execute_batch(MIGRATION_8)?;
            transaction.execute(
                "INSERT INTO schema_migrations(version, name, checksum, applied_at_utc) VALUES(8, 's7_coach', ?1, ?2)",
                params![sha256(MIGRATION_8.as_bytes()), now_utc()],
            )?;
            transaction.pragma_update(None, "user_version", 8)?;
            transaction.commit()?;
        }

        if version <= 8 {
            let transaction = connection.transaction()?;
            transaction.execute_batch(MIGRATION_9)?;
            transaction.execute(
                "INSERT INTO schema_migrations(version, name, checksum, applied_at_utc) VALUES(9, 'coach_verified_lineage', ?1, ?2)",
                params![sha256(MIGRATION_9.as_bytes()), now_utc()],
            )?;
            transaction.pragma_update(None, "user_version", 9)?;
            transaction.commit()?;
        }

        if version <= 9 {
            let transaction = connection.transaction()?;
            transaction.execute_batch(MIGRATION_10)?;
            transaction.execute(
                "INSERT INTO schema_migrations(version, name, checksum, applied_at_utc) VALUES(10, 'coach_plan_lineage', ?1, ?2)",
                params![sha256(MIGRATION_10.as_bytes()), now_utc()],
            )?;
            transaction.pragma_update(None, "user_version", 10)?;
            transaction.commit()?;
        }

        if version <= 10 {
            let transaction = connection.transaction()?;
            transaction.execute_batch(MIGRATION_11)?;
            transaction.execute(
                "INSERT INTO schema_migrations(version, name, checksum, applied_at_utc) VALUES(11, 'legacy_coach_provenance', ?1, ?2)",
                params![sha256(MIGRATION_11.as_bytes()), now_utc()],
            )?;
            transaction.pragma_update(None, "user_version", 11)?;
            transaction.commit()?;
        }

        if version <= 11 {
            let transaction = connection.transaction()?;
            transaction.execute_batch(MIGRATION_12)?;
            transaction.execute(
                "INSERT INTO schema_migrations(version, name, checksum, applied_at_utc) VALUES(12, 'planning_days_off', ?1, ?2)",
                params![sha256(MIGRATION_12.as_bytes()), now_utc()],
            )?;
            transaction.pragma_update(None, "user_version", 12)?;
            transaction.commit()?;
        }

        if version <= 12 {
            let transaction = connection.transaction()?;
            transaction.execute_batch(MIGRATION_13)?;
            transaction.execute(
                "INSERT INTO schema_migrations(version, name, checksum, applied_at_utc) VALUES(13, 'planning_phases', ?1, ?2)",
                params![sha256(MIGRATION_13.as_bytes()), now_utc()],
            )?;
            transaction.pragma_update(None, "user_version", 13)?;
            transaction.commit()?;
        }
        if version <= 13 {
            let transaction = connection.transaction()?;
            transaction.execute_batch(MIGRATION_14)?;
            // Legacy links only tell us what the plan looks like today.
            crate::execution::backfill(&transaction)?;
            transaction.execute(
                "INSERT INTO schema_migrations(version, name, checksum, applied_at_utc) VALUES(14, 'execution', ?1, ?2)",
                params![sha256(MIGRATION_14.as_bytes()), now_utc()],
            )?;
            transaction.pragma_update(None, "user_version", 14)?;
            transaction.commit()?;
        }
        if version <= 14 {
            let transaction = connection.transaction()?;
            transaction.execute_batch(MIGRATION_15)?;
            transaction.execute(
                "INSERT INTO schema_migrations(version, name, checksum, applied_at_utc) VALUES(15, 'method_seeds', ?1, ?2)",
                params![sha256(MIGRATION_15.as_bytes()), now_utc()],
            )?;
            transaction.pragma_update(None, "user_version", 15)?;
            transaction.commit()?;
        }
        if version <= 15 {
            let transaction = connection.transaction()?;
            transaction.execute_batch(MIGRATION_16)?;
            transaction.execute(
                "INSERT INTO schema_migrations(version, name, checksum, applied_at_utc) VALUES(16, 'recovery', ?1, ?2)",
                params![sha256(MIGRATION_16.as_bytes()), now_utc()],
            )?;
            transaction.pragma_update(None, "user_version", 16)?;
            transaction.commit()?;
        }
        if version <= 16 {
            let transaction = connection.transaction()?;
            transaction.execute_batch(MIGRATION_17)?;
            transaction.execute(
                "INSERT INTO schema_migrations(version, name, checksum, applied_at_utc) VALUES(17, 'health_connect_saves', ?1, ?2)",
                params![sha256(MIGRATION_17.as_bytes()), now_utc()],
            )?;
            transaction.pragma_update(None, "user_version", 17)?;
            transaction.commit()?;
        }
        Self::validate_history(connection, CURRENT_SCHEMA_VERSION)?;
        let integrity: String = connection.query_row("PRAGMA quick_check", [], |row| row.get(0))?;
        if integrity != "ok" {
            return Err(StorageError::new(format!(
                "database integrity check failed: {integrity}"
            )));
        }
        Ok(())
    }
}

fn path_metadata(path: &Path) -> Result<Option<fs::Metadata>, StorageError> {
    match fs::symlink_metadata(path) {
        Ok(metadata) => Ok(Some(metadata)),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error.into()),
    }
}

fn ensure_workspace_ready(root: &Path) -> Result<(), StorageError> {
    for name in [
        ".restore-pending",
        ".restore-committed",
        "library.sqlite3.restore-old",
        "originals.restore-old",
    ] {
        if path_metadata(&root.join(name))?.is_some() {
            return Err(StorageError::new(
                "workspace restore requires recovery before use",
            ));
        }
    }
    Ok(())
}

fn validate_recovery_paths(root: &Path) -> Result<(), StorageError> {
    for name in [".restore-pending", ".restore-committed"] {
        if let Some(metadata) = path_metadata(&root.join(name))?
            && (!metadata.file_type().is_file() || metadata.len() != 0)
        {
            return Err(StorageError::new(
                "invalid restore marker; recovery files preserved",
            ));
        }
    }
    let has_marker = path_metadata(&root.join(".restore-pending"))?.is_some()
        || path_metadata(&root.join(".restore-committed"))?.is_some();
    let paths = [
        ("library.sqlite3.restore-old", false),
        ("originals.restore-old", true),
        ("library.sqlite3", false),
        ("originals", true),
    ];
    for (name, directory) in paths {
        if !has_marker && (name == "library.sqlite3" || name == "originals") {
            continue;
        }
        if let Some(metadata) = path_metadata(&root.join(name))?
            && !(if directory {
                metadata.file_type().is_dir()
            } else {
                metadata.file_type().is_file()
            })
        {
            return Err(StorageError::new(
                "invalid restore recovery path; recovery files preserved",
            ));
        }
    }
    Ok(())
}

pub(crate) fn bump_dataset_revision(
    transaction: &rusqlite::Transaction<'_>,
    now: i64,
) -> Result<i64, StorageError> {
    transaction.execute(
        "UPDATE workspace_state
         SET dataset_revision = dataset_revision + 1, updated_at_utc = ?1
         WHERE singleton = 1",
        [now],
    )?;
    Ok(transaction.query_row(
        "SELECT dataset_revision FROM workspace_state WHERE singleton = 1",
        [],
        |row| row.get(0),
    )?)
}

pub(crate) fn now_utc() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs() as i64
}

fn sha256(bytes: &[u8]) -> String {
    let digest = Sha256::digest(bytes);
    digest.iter().map(|byte| format!("{byte:02x}")).collect()
}

#[cfg(test)]
mod workspace_lock_tests {
    use super::*;

    #[test]
    fn incomplete_rollback_blocks_imports_and_opens_until_recovery() {
        use crate::import::service::FitImportService;
        let root = tempfile::tempdir().unwrap();
        let storage = LibraryStorage::open(root.path(), "Europe/Madrid").unwrap();
        let service = FitImportService::new(storage.clone());
        let bytes = include_bytes!("../../tests/fixtures/synthetic-activity.fit");
        let decoded = service.decode_bytes(bytes).unwrap();
        fs::write(storage.originals_path().join("old.fit"), b"old original").unwrap();
        fs::rename(
            storage.originals_path(),
            root.path().join("originals.restore-old"),
        )
        .unwrap();
        fs::write(storage.originals_path(), b"obstruction").unwrap();
        fs::write(root.path().join(".restore-pending"), b"").unwrap();
        assert!(storage.recover_pending_restore().is_err());
        fs::remove_file(storage.originals_path()).unwrap();
        fs::create_dir(storage.originals_path()).unwrap();

        assert!(
            service
                .import_decoded("activity.fit", bytes, &decoded)
                .is_err()
        );
        assert!(storage.dataset_revision().is_err());
        assert!(LibraryStorage::open(root.path(), "Europe/Madrid").is_err());
        assert!(
            !storage
                .originals_path()
                .join(format!("{}.fit", decoded.sha256))
                .exists()
        );
        storage.recover_pending_restore().unwrap();
        assert_eq!(
            fs::read(storage.originals_path().join("old.fit")).unwrap(),
            b"old original"
        );
        service.import_bytes("activity.fit", bytes).unwrap();
        assert!(storage.has_original(&decoded.sha256).unwrap());
        assert_eq!(
            fs::read(
                storage
                    .originals_path()
                    .join(format!("{}.fit", decoded.sha256))
            )
            .unwrap(),
            bytes
        );
        drop(service);
        drop(storage);
        let recovered = LibraryStorage::open(root.path(), "Europe/Madrid").unwrap();
        assert!(recovered.has_original(&decoded.sha256).unwrap());
        assert_eq!(
            fs::read(
                recovered
                    .originals_path()
                    .join(format!("{}.fit", decoded.sha256))
            )
            .unwrap(),
            bytes
        );
    }

    #[test]
    fn unresolved_committed_and_invalid_markers_block_access_without_cleanup() {
        for marker in [".restore-committed", ".restore-pending"] {
            let root = tempfile::tempdir().unwrap();
            let storage = LibraryStorage::open(root.path(), "Europe/Madrid").unwrap();
            fs::write(root.path().join(marker), b"not a valid marker").unwrap();
            assert!(storage.dataset_revision().is_err());
            assert!(storage.mutation_guard().is_err());
            assert!(LibraryStorage::open(root.path(), "Europe/Madrid").is_err());
            assert!(storage.recover_pending_restore().is_err());
            assert_eq!(
                fs::read(root.path().join(marker)).unwrap(),
                b"not a valid marker"
            );
            drop(storage);
            assert!(LibraryStorage::open(root.path(), "Europe/Madrid").is_err());
            assert_eq!(
                fs::read(root.path().join(marker)).unwrap(),
                b"not a valid marker"
            );
        }
    }

    #[test]
    fn incomplete_committed_restore_stays_blocked_when_recovery_fails() {
        let root = tempfile::tempdir().unwrap();
        let storage = LibraryStorage::open(root.path(), "Europe/Madrid").unwrap();
        fs::write(storage.originals_path().join("old.fit"), b"old original").unwrap();
        fs::rename(
            storage.originals_path(),
            root.path().join("originals.restore-old"),
        )
        .unwrap();
        fs::write(root.path().join(".restore-committed"), b"").unwrap();
        assert!(storage.dataset_revision().is_err());
        assert!(storage.mutation_guard().is_err());
        assert!(LibraryStorage::open(root.path(), "Europe/Madrid").is_err());
        assert!(storage.recover_pending_restore().is_err());
        assert!(root.path().join(".restore-committed").exists());
        assert_eq!(
            fs::read(root.path().join("originals.restore-old/old.fit")).unwrap(),
            b"old original"
        );
    }

    #[cfg(unix)]
    #[test]
    fn symlinked_recovery_marker_is_preserved() {
        let root = tempfile::tempdir().unwrap();
        let storage = LibraryStorage::open(root.path(), "Europe/Madrid").unwrap();
        std::os::unix::fs::symlink(
            root.path().join("missing"),
            root.path().join(".restore-pending"),
        )
        .unwrap();
        assert!(storage.recover_pending_restore().is_err());
        assert!(storage.dataset_revision().is_err());
        drop(storage);
        assert!(LibraryStorage::open(root.path(), "Europe/Madrid").is_err());
        assert!(
            fs::symlink_metadata(root.path().join(".restore-pending"))
                .unwrap()
                .file_type()
                .is_symlink()
        );
    }

    #[test]
    fn recovery_guard_retains_mutation_lock_after_recovery() {
        let root = tempfile::tempdir().unwrap();
        let storage = LibraryStorage::open(root.path(), "Europe/Madrid").unwrap();
        let second = LibraryStorage::open(root.path(), "Europe/Madrid").unwrap();
        fs::write(root.path().join(".restore-pending"), b"").unwrap();
        fs::rename(
            storage.database_path(),
            root.path().join("library.sqlite3.restore-old"),
        )
        .unwrap();
        let guard = storage.recovery_guard().unwrap();
        assert!(!root.path().join(".restore-pending").exists());
        assert!(second.workspace_lock.mutation_gate.try_lock().is_err());
        drop(guard);
        assert!(second.workspace_lock.mutation_gate.try_lock().is_ok());
    }

    #[test]
    fn independently_opened_handles_and_clones_share_mutation_gate() {
        let root = tempfile::tempdir().unwrap();
        let first = LibraryStorage::open(root.path(), "Europe/Madrid").unwrap();
        let second = LibraryStorage::open(&root.path().join("."), "Europe/Madrid").unwrap();
        let clone = first.clone();
        let guard = first.mutation_guard().unwrap();
        assert!(second.workspace_lock.mutation_gate.try_lock().is_err());
        assert!(clone.workspace_lock.mutation_gate.try_lock().is_err());
        drop(guard);
        assert!(second.workspace_lock.mutation_gate.try_lock().is_ok());
    }
}
