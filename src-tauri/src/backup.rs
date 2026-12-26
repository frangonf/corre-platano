mod readable;
pub(crate) use readable::create_export_with_recovery;
pub use readable::create_readable_export;

use std::{
    collections::HashSet,
    fmt, fs,
    io::{Read as _, Write as _},
    path::{Path, PathBuf},
};

use rusqlite::{Connection, OptionalExtension as _};
use sha2::{Digest as _, Sha256};
use zip::{CompressionMethod, ZipArchive, ZipWriter, write::SimpleFileOptions};

use crate::storage::{CURRENT_SCHEMA_VERSION, LibraryStorage, StorageError, now_utc};

pub(crate) const MAX_ARCHIVE_BYTES: u64 = 2 * 1024 * 1024 * 1024;
const SNAPSHOT_FORMAT_VERSION: u32 = 1;
const MAX_RESTORE_DATABASE_BYTES: u64 = 512 * 1024 * 1024;
const MAX_RESTORE_ORIGINAL_BYTES: u64 = 32 * 1024 * 1024;

#[derive(Debug)]
pub struct BackupError {
    message: String,
}

impl BackupError {
    fn new(message: impl Into<String>) -> Self {
        Self {
            message: message.into(),
        }
    }
}

impl fmt::Display for BackupError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str(&self.message)
    }
}

impl std::error::Error for BackupError {}

impl From<std::io::Error> for BackupError {
    fn from(error: std::io::Error) -> Self {
        Self::new(error.to_string())
    }
}

impl From<rusqlite::Error> for BackupError {
    fn from(error: rusqlite::Error) -> Self {
        Self::new(error.to_string())
    }
}

impl From<StorageError> for BackupError {
    fn from(error: StorageError) -> Self {
        Self::new(error.to_string())
    }
}

impl From<zip::result::ZipError> for BackupError {
    fn from(error: zip::result::ZipError) -> Self {
        Self::new(error.to_string())
    }
}

#[derive(Debug, serde::Deserialize, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct SnapshotManifest {
    format_version: u32,
    schema_version: i64,
    dataset_revision: i64,
    created_at_utc: i64,
    database: SnapshotEntry,
    originals: Vec<SnapshotEntry>,
    #[serde(default)]
    map_packs: serde_json::Value,
}

#[derive(Debug, serde::Deserialize, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct SnapshotEntry {
    path: String,
    bytes: u64,
    sha256: String,
}

// Maps are independently installed. Never copy device paths or archive bytes.
fn map_inventory(storage: &LibraryStorage) -> serde_json::Value {
    use serde_json::json;
    match crate::maps::MapPackService::for_workspace(storage.root()).status() {
        Ok(status) => json!({
            "included":false,
            "vector":status.pack.map(|p|json!({"id":p.id,"sha256":p.sha256,"bytes":p.bytes,"origin":p.origin})),
            "terrain":status.terrain_pack.map(|p|json!({"id":p.id,"sha256":p.sha256,"bytes":p.bytes})),
        }),
        Err(_) => json!({"included":false,"status":"unavailable"}),
    }
}

pub fn create_snapshot(storage: &LibraryStorage, destination: &Path) -> Result<(), BackupError> {
    let _guard = storage.mutation_guard()?;
    if has_active_imports(&*storage.connection()?)? {
        return Err(BackupError::new(
            "wait for active FIT imports before creating a snapshot",
        ));
    }
    let work = crate::commands::backup::stage_database(storage.root())?;
    let database_snapshot = work.path().join("library.sqlite3");
    storage.connection()?.backup(
        rusqlite::MAIN_DB,
        &database_snapshot,
        None::<fn(rusqlite::backup::Progress)>,
    )?;

    if fs::metadata(&database_snapshot)?.len() > MAX_RESTORE_DATABASE_BYTES {
        return Err(BackupError::new("database exceeds restore size limit"));
    }

    let snapshot_connection = Connection::open(&database_snapshot)?;
    let schema_version: i64 =
        snapshot_connection.pragma_query_value(None, "user_version", |row| row.get(0))?;
    let dataset_revision: i64 = snapshot_connection.query_row(
        "SELECT dataset_revision FROM workspace_state WHERE singleton = 1",
        [],
        |row| row.get(0),
    )?;
    let mut statement = snapshot_connection
        .prepare("SELECT sha256, storage_name, byte_length FROM original_files ORDER BY sha256")?;
    let original_rows = statement
        .query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, i64>(2)?,
            ))
        })?
        .collect::<Result<Vec<_>, _>>()?;
    drop(statement);
    drop(snapshot_connection);

    let mut originals = Vec::with_capacity(original_rows.len());
    if let Some(parent) = destination.parent() {
        fs::create_dir_all(parent)?;
    }
    let temporary = temporary_archive_path(destination);
    let _ = fs::remove_file(&temporary);
    let output = fs::OpenOptions::new()
        .create_new(true)
        .write(true)
        .open(&temporary)?;
    let mut archive = ZipWriter::new(output);
    let options = SimpleFileOptions::default().compression_method(CompressionMethod::Stored);
    archive.start_file("library.sqlite3", options)?;
    let mut database = fs::File::open(&database_snapshot)?;
    let mut hash = Sha256::new();
    let mut buffer = [0; 65536];
    loop {
        let n = database.read(&mut buffer)?;
        if n == 0 {
            break;
        }
        hash.update(&buffer[..n]);
        archive.write_all(&buffer[..n])?;
    }
    let database_size = database.metadata()?.len();
    drop(database);
    for (expected_hash, storage_name, expected_bytes) in original_rows {
        if !is_original_name(&storage_name)
            || storage_name != format!("{expected_hash}.fit")
            || !(1..=MAX_RESTORE_ORIGINAL_BYTES as i64).contains(&expected_bytes)
        {
            return Err(BackupError::new("original storage name is not canonical"));
        }
        let bytes = fs::read(storage.originals_path().join(&storage_name))?;
        let actual_hash = sha256(&bytes);
        if actual_hash != expected_hash || i64::try_from(bytes.len()).ok() != Some(expected_bytes) {
            return Err(BackupError::new(format!(
                "original {storage_name} does not match database metadata"
            )));
        }
        let path = format!("originals/{storage_name}");
        originals.push(SnapshotEntry {
            path: path.clone(),
            bytes: bytes.len() as u64,
            sha256: actual_hash,
        });
        archive.start_file(path, options)?;
        archive.write_all(&bytes)?;
    }

    let manifest = SnapshotManifest {
        format_version: SNAPSHOT_FORMAT_VERSION,
        schema_version,
        dataset_revision,
        created_at_utc: now_utc(),
        database: SnapshotEntry {
            path: "library.sqlite3".to_string(),
            bytes: database_size,
            sha256: hash.finalize().iter().map(|b| format!("{b:02x}")).collect(),
        },
        originals,
        map_packs: map_inventory(storage),
    };
    let manifest_bytes = serde_json::to_vec_pretty(&manifest)
        .map_err(|error| BackupError::new(error.to_string()))?;

    if manifest_bytes.len() > 1024 * 1024 {
        return Err(BackupError::new("manifest exceeds restore size limit"));
    }
    archive.start_file("manifest.json", options)?;
    archive.write_all(&manifest_bytes)?;
    let output = archive.finish()?;
    if output.metadata()?.len() > MAX_ARCHIVE_BYTES {
        return Err(BackupError::new("backup exceeds restore size limit"));
    }
    output.sync_all()?;
    fs::rename(&temporary, destination)?;
    Ok(())
}

pub fn restore_snapshot(storage: &LibraryStorage, source: &Path) -> Result<(), BackupError> {
    let _guard = storage.recovery_guard()?;
    let (consent_revision, enabled_categories, consent_updated_at): (i64, String, i64) = {
        let connection = storage.connection()?;
        if has_active_imports(&connection)? {
            return Err(BackupError::new(
                "cancel or finish active FIT imports before restoring a snapshot",
            ));
        }
        if crate::coach::records::has_active_coach_run(&connection)? {
            return Err(BackupError::new(
                "cancel or finish the active coach run before restoring a snapshot",
            ));
        }
        connection.query_row(
            "SELECT consent_revision, enabled_categories_json, updated_at_utc
             FROM coach_config WHERE singleton = 1",
            [],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        )?
    };
    let work = storage.root().join(".restore-staging");
    reset_directory(&work)?;
    let staged = read_snapshot(&work, source)?;
    // Restore coach history, not the source workspace's permission to share it.
    let updated = staged.connection()?.execute(
        "UPDATE coach_config SET consent_revision = ?1, enabled_categories_json = ?2,
             updated_at_utc = ?3 WHERE singleton = 1",
        rusqlite::params![consent_revision, enabled_categories, consent_updated_at],
    )?;
    if updated == 0 {
        return Err(BackupError::new(
            "snapshot database is missing coach configuration",
        ));
    }
    staged.interrupt_active_coach_runs()?;
    drop(staged);

    replace_workspace(storage, &work)?;
    let _ = fs::remove_dir_all(work);
    Ok(())
}

fn read_snapshot(work: &Path, source: &Path) -> Result<LibraryStorage, BackupError> {
    fs::create_dir_all(work.join("originals"))?;

    let input = fs::File::open(source)?;
    if input.metadata()?.len() > MAX_ARCHIVE_BYTES {
        return Err(BackupError::new("backup exceeds restore size limit"));
    }
    let mut archive = ZipArchive::new(input)?;
    let manifest: SnapshotManifest = {
        let mut entry = archive.by_name("manifest.json")?;
        if entry.size() > 1024 * 1024 {
            return Err(BackupError::new("snapshot manifest is too large"));
        }
        let mut bytes = Vec::with_capacity(entry.size() as usize);
        entry.read_to_end(&mut bytes)?;
        serde_json::from_slice(&bytes)
            .map_err(|error| BackupError::new(format!("invalid snapshot manifest: {error}")))?
    };
    validate_manifest(&manifest)?;

    extract_checked(
        &mut archive,
        &manifest.database,
        &work.join("library.sqlite3"),
        MAX_RESTORE_DATABASE_BYTES,
    )?;
    for original in &manifest.originals {
        let name = original
            .path
            .strip_prefix("originals/")
            .filter(|name| is_original_name(name))
            .ok_or_else(|| BackupError::new("snapshot contains an invalid original path"))?;
        extract_checked(
            &mut archive,
            original,
            &work.join("originals").join(name),
            MAX_RESTORE_ORIGINAL_BYTES,
        )?;
    }
    drop(archive);

    let original = Connection::open_with_flags(
        work.join("library.sqlite3"),
        rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY,
    )?;
    let original_version: i64 =
        original.pragma_query_value(None, "user_version", |row| row.get(0))?;
    let original_revision: i64 = original.query_row(
        "SELECT dataset_revision FROM workspace_state WHERE singleton = 1",
        [],
        |row| row.get(0),
    )?;
    if original_version != manifest.schema_version || original_revision != manifest.dataset_revision
    {
        return Err(BackupError::new(
            "snapshot database does not match its manifest",
        ));
    }
    drop(original);

    let staged = LibraryStorage::open(work, "Europe/Madrid")?;
    if staged.schema_version()? != CURRENT_SCHEMA_VERSION
        || staged.dataset_revision()? != manifest.dataset_revision
    {
        return Err(BackupError::new(
            "snapshot database does not match its manifest",
        ));
    }
    validate_original_inventory(&staged, &manifest)?;
    let foreign_key_error: Option<String> = staged
        .connection()?
        .query_row("PRAGMA foreign_key_check", [], |row| row.get(0))
        .optional()?;
    if foreign_key_error.is_some() {
        return Err(BackupError::new("snapshot database has invalid references"));
    }

    let integrity: String = staged
        .connection()?
        .query_row("PRAGMA quick_check", [], |row| row.get(0))?;
    if integrity != "ok" {
        return Err(BackupError::new("Backup database integrity check failed"));
    }
    Ok(staged)
}

pub(crate) fn check_snapshot(root: &Path, source: &Path) -> Result<i64, BackupError> {
    let folder = crate::commands::backup::stage_database(root)?;
    let staged = read_snapshot(folder.path(), source)?;
    let count = staged
        .connection()?
        .query_row("SELECT COUNT(*) FROM original_files", [], |r| r.get(0))?;
    Ok(count)
}

fn has_active_imports(connection: &Connection) -> Result<bool, BackupError> {
    Ok(connection.query_row(
        "SELECT EXISTS(
            SELECT 1 FROM import_jobs WHERE status IN ('queued', 'running')
         )",
        [],
        |row| row.get(0),
    )?)
}

fn validate_manifest(manifest: &SnapshotManifest) -> Result<(), BackupError> {
    if manifest.format_version != SNAPSHOT_FORMAT_VERSION {
        return Err(BackupError::new(format!(
            "unsupported snapshot format {}",
            manifest.format_version
        )));
    }
    if manifest.schema_version > CURRENT_SCHEMA_VERSION || manifest.schema_version < 1 {
        return Err(BackupError::new(format!(
            "unsupported snapshot schema {}",
            manifest.schema_version
        )));
    }
    if manifest.database.path != "library.sqlite3" {
        return Err(BackupError::new("snapshot database path is invalid"));
    }
    let mut paths = HashSet::new();
    for original in &manifest.originals {
        let expected_path = format!("originals/{}.fit", original.sha256);
        if original.path != expected_path
            || !is_original_name(original.path.trim_start_matches("originals/"))
            || !paths.insert(&original.path)
        {
            return Err(BackupError::new(
                "snapshot original inventory is not canonical",
            ));
        }
    }
    Ok(())
}

fn validate_original_inventory(
    staged: &LibraryStorage,
    manifest: &SnapshotManifest,
) -> Result<(), BackupError> {
    let connection = staged.connection()?;
    let mut statement = connection
        .prepare("SELECT sha256, byte_length, storage_name FROM original_files ORDER BY sha256")?;
    let database_originals = statement
        .query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, i64>(1)?,
                row.get::<_, String>(2)?,
            ))
        })?
        .collect::<Result<Vec<_>, _>>()?;
    if database_originals.len() != manifest.originals.len() {
        return Err(BackupError::new(
            "snapshot original inventory does not match its database",
        ));
    }
    for (sha256, byte_length, name) in database_originals {
        if name != format!("{sha256}.fit") {
            return Err(BackupError::new("invalid original storage name"));
        }
        let matches = manifest.originals.iter().any(|original| {
            original.sha256 == sha256 && i64::try_from(original.bytes).ok() == Some(byte_length)
        });
        if !matches {
            return Err(BackupError::new(
                "snapshot original inventory does not match its database",
            ));
        }
    }
    Ok(())
}

fn extract_checked(
    archive: &mut ZipArchive<fs::File>,
    expected: &SnapshotEntry,
    destination: &Path,
    max_bytes: u64,
) -> Result<(), BackupError> {
    if expected.bytes > max_bytes {
        return Err(BackupError::new(format!(
            "snapshot entry {} exceeds its size limit",
            expected.path
        )));
    }
    let mut entry = archive.by_name(&expected.path)?;
    if entry.size() != expected.bytes || entry.size() > max_bytes {
        return Err(BackupError::new(format!(
            "snapshot entry {} has an unexpected size",
            expected.path
        )));
    }
    let mut output = fs::File::create_new(destination)?;
    let mut hash = Sha256::new();
    let mut buffer = [0; 65536];
    let mut total = 0;
    loop {
        let n = entry.read(&mut buffer)?;
        if n == 0 {
            break;
        }
        total += n as u64;
        if total > expected.bytes {
            return Err(BackupError::new("entry exceeded declared size"));
        }
        hash.update(&buffer[..n]);
        output.write_all(&buffer[..n])?;
    }
    let digest: String = hash.finalize().iter().map(|b| format!("{b:02x}")).collect();
    if total != expected.bytes || digest != expected.sha256 {
        return Err(BackupError::new(format!(
            "snapshot entry {} failed checksum validation",
            expected.path
        )));
    }
    output.sync_all()?;
    Ok(())
}

// A pending marker means the old workspace remains authoritative. The atomic
// marker rename commits both replacements before either recovery copy is removed.
pub(crate) fn recover_workspace(root: &Path) -> Result<(), BackupError> {
    let database = root.join("library.sqlite3");
    let originals = root.join("originals");
    let old_database = root.join("library.sqlite3.restore-old");
    let old_originals = root.join("originals.restore-old");
    let pending = root.join(".restore-pending");
    let committed = root.join(".restore-committed");

    if committed.exists() {
        if !database.is_file() || !originals.is_dir() || pending.exists() {
            return Err(BackupError::new(
                "ambiguous committed restore; recovery files preserved",
            ));
        }
        if old_database.exists() {
            fs::remove_file(&old_database)?;
        }
        if old_originals.exists() {
            fs::remove_dir_all(&old_originals)?;
        }
        fs::remove_file(committed)?;
    } else if pending.exists() {
        if old_database.exists() {
            // A previously started app may have opened a replacement database.
            remove_sidecars(&database)?;
            if database.exists() {
                fs::remove_file(&database)?;
            }
            fs::rename(&old_database, &database)?;
        } else if !database.is_file() {
            return Err(BackupError::new("restore recovery database is missing"));
        }
        if old_originals.exists() {
            if originals.exists() {
                fs::remove_dir_all(&originals)?;
            }
            fs::rename(&old_originals, &originals)?;
        } else if !originals.is_dir() {
            return Err(BackupError::new("restore recovery originals are missing"));
        }
        if pending.exists() {
            fs::remove_file(pending)?;
        }
    } else if old_database.exists() || old_originals.exists() {
        // Markerless legacy cleanup or rollback is ambiguous; preserve both versions.
        return Err(BackupError::new(
            "ambiguous interrupted restore; recovery files preserved",
        ));
    }
    Ok(())
}

fn replace_workspace(storage: &LibraryStorage, staged_root: &Path) -> Result<(), BackupError> {
    let _exclusive = storage.checkpoint_for_replacement()?;
    remove_sidecars(storage.database_path())?;
    remove_sidecars(&staged_root.join("library.sqlite3"))?;

    let root = storage.root();
    let pending = root.join(".restore-pending");
    let committed = root.join(".restore-committed");
    fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&pending)?;
    let result = (|| -> Result<(), BackupError> {
        fs::rename(
            storage.database_path(),
            root.join("library.sqlite3.restore-old"),
        )?;
        fs::rename(storage.originals_path(), root.join("originals.restore-old"))?;
        fs::rename(staged_root.join("library.sqlite3"), storage.database_path())?;
        fs::rename(staged_root.join("originals"), storage.originals_path())?;
        fs::rename(&pending, &committed)?;
        Ok(())
    })();
    if let Err(error) = result {
        return match recover_workspace(root) {
            Ok(()) => Err(error),
            Err(recovery) => Err(BackupError::new(format!(
                "{error}; restore recovery failed: {recovery}"
            ))),
        };
    }
    // The restore is committed, but the workspace remains blocked until cleanup succeeds.
    recover_workspace(root).map_err(|error| {
        BackupError::new(format!(
            "restore committed but cleanup failed; workspace requires recovery: {error}"
        ))
    })
}

fn reset_directory(path: &Path) -> Result<(), BackupError> {
    let _ = fs::remove_dir_all(path);
    fs::create_dir_all(path)?;
    Ok(())
}

fn remove_sidecars(database: &Path) -> Result<(), BackupError> {
    let path = database.to_string_lossy();
    for suffix in ["-wal", "-shm"] {
        if let Err(error) = fs::remove_file(PathBuf::from(format!("{path}{suffix}")))
            && error.kind() != std::io::ErrorKind::NotFound
        {
            return Err(error.into());
        }
    }
    Ok(())
}

fn temporary_archive_path(destination: &Path) -> PathBuf {
    PathBuf::from(format!("{}.tmp", destination.to_string_lossy()))
}

pub(crate) fn is_original_name(name: &str) -> bool {
    name.len() == 68
        && name.ends_with(".fit")
        && name.as_bytes()[..64]
            .iter()
            .all(|byte| byte.is_ascii_hexdigit())
        && !name.contains('/')
        && !name.contains('\\')
}

fn sha256(bytes: &[u8]) -> String {
    let digest = Sha256::digest(bytes);
    digest.iter().map(|byte| format!("{byte:02x}")).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::coach::{
        ConsentCategory,
        records::{
            NewCoachRun, NewProposal, NewProposalChange, ProposalChangeOperation, ProposalStatus,
            RunLimits, RunRecord, RunStatus,
        },
    };

    fn begin_coach_run(storage: &LibraryStorage) -> RunRecord {
        let conversation = storage.create_coach_conversation(None).unwrap();
        storage
            .begin_coach_run(&NewCoachRun {
                id: "snapshot-run".to_owned(),
                conversation_id: conversation.id,
                provider: "opencode-go".to_owned(),
                model: "deepseek-v4-flash".to_owned(),
                consent_revision: 1,
                dataset_revision: 0,
                calendar_revision: 0,
                limits: RunLimits {
                    max_rounds: 5,
                    max_tool_calls: 8,
                    max_output_tokens: 1_024,
                },
            })
            .unwrap()
    }

    #[test]
    fn independent_open_does_not_recover_an_active_restore() {
        let root = tempfile::tempdir().unwrap();
        let storage = LibraryStorage::open(root.path(), "Europe/Madrid").unwrap();
        storage
            .connection()
            .unwrap()
            .execute(
                "UPDATE workspace_state SET dataset_revision = 42 WHERE singleton = 1",
                [],
            )
            .unwrap();
        let _guard = storage.mutation_guard().unwrap();
        fs::write(root.path().join(".restore-pending"), b"").unwrap();
        fs::rename(
            storage.database_path(),
            root.path().join("library.sqlite3.restore-old"),
        )
        .unwrap();

        // Opening a second handle at this exact restore boundary must not run recovery.
        assert!(LibraryStorage::open(root.path(), "Europe/Madrid").is_err());
        assert!(storage.dataset_revision().is_err());
        assert!(!root.path().join("library.sqlite3").exists());
        assert!(root.path().join(".restore-pending").exists());
        assert!(root.path().join("library.sqlite3.restore-old").is_file());
    }

    #[test]
    fn another_process_cannot_recover_a_workspace_held_by_a_clone() {
        const CHILD_ROOT: &str = "CORRE_TEST_LOCKED_WORKSPACE";
        if let Some(root) = std::env::var_os(CHILD_ROOT) {
            let error = LibraryStorage::open(Path::new(&root), "Europe/Madrid").unwrap_err();
            assert!(
                error.to_string().contains("workspace is already open"),
                "{error}"
            );
            return;
        }

        let root = tempfile::tempdir().unwrap();
        let storage = LibraryStorage::open(root.path(), "Europe/Madrid").unwrap();
        let clone = storage.clone();
        storage
            .connection()
            .unwrap()
            .execute(
                "UPDATE workspace_state SET dataset_revision = 42 WHERE singleton = 1",
                [],
            )
            .unwrap();
        fs::write(root.path().join(".restore-pending"), b"").unwrap();
        fs::rename(
            storage.database_path(),
            root.path().join("library.sqlite3.restore-old"),
        )
        .unwrap();
        drop(storage);
        let output = std::process::Command::new(std::env::current_exe().unwrap())
            .args([
                "--exact",
                "backup::tests::another_process_cannot_recover_a_workspace_held_by_a_clone",
                "--nocapture",
            ])
            .env(CHILD_ROOT, root.path())
            .output()
            .unwrap();
        assert!(
            output.status.success(),
            "child failed: {}",
            String::from_utf8_lossy(&output.stderr)
        );
        assert!(root.path().join(".restore-pending").exists());
        assert!(root.path().join("library.sqlite3.restore-old").is_file());
        drop(clone);
        let recovered = LibraryStorage::open(root.path(), "Europe/Madrid").unwrap();
        assert_eq!(recovered.dataset_revision().unwrap(), 42);
    }

    #[test]
    fn startup_recovers_each_pending_rename_and_interrupted_rollback() {
        for step in 0..=6 {
            let root = tempfile::tempdir().unwrap();
            let storage = LibraryStorage::open(root.path(), "Europe/Madrid").unwrap();
            storage
                .connection()
                .unwrap()
                .execute(
                    "UPDATE workspace_state SET dataset_revision = 42 WHERE singleton = 1",
                    [],
                )
                .unwrap();
            fs::write(storage.originals_path().join("old.fit"), b"old original").unwrap();
            drop(storage);
            let stage = root.path().join(".restore-staging");
            let replacement = LibraryStorage::open(&stage, "Europe/Madrid").unwrap();
            replacement
                .connection()
                .unwrap()
                .execute(
                    "UPDATE workspace_state SET dataset_revision = 99 WHERE singleton = 1",
                    [],
                )
                .unwrap();
            fs::write(
                replacement.originals_path().join("new.fit"),
                b"new original",
            )
            .unwrap();
            drop(replacement);
            let db = root.path().join("library.sqlite3");
            let old_db = root.path().join("library.sqlite3.restore-old");
            let originals = root.path().join("originals");
            let old_originals = root.path().join("originals.restore-old");
            fs::write(root.path().join(".restore-pending"), b"").unwrap();
            if step >= 1 {
                fs::rename(&db, &old_db).unwrap();
            }
            if step >= 2 {
                fs::rename(&originals, &old_originals).unwrap();
            }
            if step >= 3 {
                fs::rename(stage.join("library.sqlite3"), &db).unwrap();
            }
            if step >= 4 {
                fs::rename(stage.join("originals"), &originals).unwrap();
            }
            // Recovery itself may be interrupted after either destructive operation.
            if step >= 5 {
                fs::remove_file(&db).unwrap();
            }
            if step >= 6 {
                fs::rename(&old_db, &db).unwrap();
            }

            let recovered = LibraryStorage::open(root.path(), "Europe/Madrid").unwrap();
            assert_eq!(recovered.dataset_revision().unwrap(), 42, "step {step}");
            assert_eq!(
                fs::read(recovered.originals_path().join("old.fit")).unwrap(),
                b"old original",
                "step {step}"
            );
            assert!(
                !recovered.originals_path().join("new.fit").exists(),
                "step {step}"
            );
            drop(recovered);
            assert_eq!(
                LibraryStorage::open(root.path(), "Europe/Madrid")
                    .unwrap()
                    .dataset_revision()
                    .unwrap(),
                42
            );
        }
    }

    #[test]
    fn committed_restore_survives_interrupted_cleanup() {
        for removed in 0..=2 {
            let root = tempfile::tempdir().unwrap();
            let storage = LibraryStorage::open(root.path(), "Europe/Madrid").unwrap();
            storage
                .connection()
                .unwrap()
                .execute(
                    "UPDATE workspace_state SET dataset_revision = 99 WHERE singleton = 1",
                    [],
                )
                .unwrap();
            fs::write(storage.originals_path().join("new.fit"), b"new original").unwrap();
            drop(storage);
            fs::write(
                root.path().join("library.sqlite3.restore-old"),
                b"old database",
            )
            .unwrap();
            fs::create_dir(root.path().join("originals.restore-old")).unwrap();
            fs::write(
                root.path().join("originals.restore-old/old.fit"),
                b"old original",
            )
            .unwrap();
            fs::write(root.path().join(".restore-committed"), b"").unwrap();
            if removed >= 1 {
                fs::remove_file(root.path().join("library.sqlite3.restore-old")).unwrap();
            }
            if removed >= 2 {
                fs::remove_dir_all(root.path().join("originals.restore-old")).unwrap();
            }
            let recovered = LibraryStorage::open(root.path(), "Europe/Madrid").unwrap();
            assert_eq!(recovered.dataset_revision().unwrap(), 99);
            assert_eq!(
                fs::read(recovered.originals_path().join("new.fit")).unwrap(),
                b"new original"
            );
            assert!(!root.path().join(".restore-committed").exists());
        }
    }

    #[test]
    fn recovery_preserves_old_database_when_sidecar_cannot_be_removed() {
        let root = tempfile::tempdir().unwrap();
        let storage = LibraryStorage::open(root.path(), "Europe/Madrid").unwrap();
        drop(storage);
        fs::rename(
            root.path().join("library.sqlite3"),
            root.path().join("library.sqlite3.restore-old"),
        )
        .unwrap();
        fs::write(root.path().join(".restore-pending"), b"").unwrap();
        fs::create_dir(root.path().join("library.sqlite3-wal")).unwrap();
        assert!(LibraryStorage::open(root.path(), "Europe/Madrid").is_err());
        assert!(root.path().join("library.sqlite3.restore-old").is_file());
    }

    #[test]
    fn ambiguous_legacy_database_preserves_both_versions() {
        let root = tempfile::tempdir().unwrap();
        let storage = LibraryStorage::open(root.path(), "Europe/Madrid").unwrap();
        storage
            .connection()
            .unwrap()
            .execute(
                "UPDATE workspace_state SET dataset_revision = 42 WHERE singleton = 1",
                [],
            )
            .unwrap();
        storage
            .connection()
            .unwrap()
            .backup(
                rusqlite::MAIN_DB,
                root.path().join("old-copy.sqlite3"),
                None::<fn(rusqlite::backup::Progress)>,
            )
            .unwrap();
        storage
            .connection()
            .unwrap()
            .execute(
                "UPDATE workspace_state SET dataset_revision = 99 WHERE singleton = 1",
                [],
            )
            .unwrap();
        drop(storage);
        fs::rename(
            root.path().join("old-copy.sqlite3"),
            root.path().join("library.sqlite3.restore-old"),
        )
        .unwrap();

        assert!(LibraryStorage::open(root.path(), "Europe/Madrid").is_err());
        for (name, expected) in [("library.sqlite3", 99), ("library.sqlite3.restore-old", 42)] {
            let connection = Connection::open(root.path().join(name)).unwrap();
            let revision: i64 = connection
                .query_row(
                    "SELECT dataset_revision FROM workspace_state WHERE singleton = 1",
                    [],
                    |row| row.get(0),
                )
                .unwrap();
            assert_eq!(revision, expected, "{name}");
        }
    }

    #[test]
    fn ambiguous_legacy_originals_are_not_discarded() {
        let root = tempfile::tempdir().unwrap();
        let storage = LibraryStorage::open(root.path(), "Europe/Madrid").unwrap();
        drop(storage);
        fs::create_dir(root.path().join("originals.restore-old")).unwrap();
        fs::write(
            root.path().join("originals.restore-old/old.fit"),
            b"old original",
        )
        .unwrap();
        assert!(LibraryStorage::open(root.path(), "Europe/Madrid").is_err());
        assert_eq!(
            fs::read(root.path().join("originals.restore-old/old.fit")).unwrap(),
            b"old original"
        );
    }

    #[test]
    fn backup_check_does_not_replace_or_lock_the_live_library() {
        let root = tempfile::tempdir().unwrap();
        let storage = LibraryStorage::open(root.path(), "UTC").unwrap();
        let path = root.path().join("check.zip");
        create_snapshot(&storage, &path).unwrap();
        let reader = storage.connection().unwrap();
        reader
            .execute(
                "UPDATE workspace_state SET dataset_revision=99 WHERE singleton=1",
                [],
            )
            .unwrap();
        assert_eq!(check_snapshot(root.path(), &path).unwrap(), 0);
        fs::write(&path, b"torn snapshot").unwrap();
        assert!(check_snapshot(root.path(), &path).is_err());
        assert_eq!(storage.dataset_revision().unwrap(), 99);
    }

    #[test]
    fn open_readers_prevent_replacement_until_closed() {
        let root = tempfile::tempdir().unwrap();
        let storage = LibraryStorage::open(root.path(), "UTC").unwrap();
        let file = root.path().join("backup.zip");
        create_snapshot(&storage, &file).unwrap();
        let other = LibraryStorage::open(root.path(), "UTC").unwrap();
        let reader = other.connection().unwrap();
        assert!(
            restore_snapshot(&storage, &file)
                .unwrap_err()
                .to_string()
                .contains("in use")
        );
        assert_eq!(storage.schema_version().unwrap(), CURRENT_SCHEMA_VERSION);
        drop(reader);
        restore_snapshot(&storage, &file).unwrap();
    }

    #[test]
    fn snapshot_restore_succeeds_and_survives_restart() {
        let root = tempfile::tempdir().unwrap();
        let storage = LibraryStorage::open(root.path(), "Europe/Madrid").unwrap();
        assert_eq!(storage.dataset_revision().unwrap(), 0);
        storage
            .connection()
            .unwrap()
            .execute(
                "UPDATE workspace_state SET dataset_revision = 42 WHERE singleton = 1",
                [],
            )
            .unwrap();
        let snapshot = root.path().join("snapshot.zip");
        create_snapshot(&storage, &snapshot).unwrap();
        storage
            .connection()
            .unwrap()
            .execute(
                "UPDATE workspace_state SET dataset_revision = 99 WHERE singleton = 1",
                [],
            )
            .unwrap();
        restore_snapshot(&storage, &snapshot).unwrap();
        assert_eq!(storage.dataset_revision().unwrap(), 42);
        drop(storage);
        assert_eq!(
            LibraryStorage::open(root.path(), "Europe/Madrid")
                .unwrap()
                .dataset_revision()
                .unwrap(),
            42
        );
    }

    #[test]
    fn restore_keeps_destination_coach_consent() {
        use ConsentCategory::{ActivityFacts, Notes, PlanningContext};

        let source_root = tempfile::tempdir().unwrap();
        let source = LibraryStorage::open(source_root.path(), "Europe/Madrid").unwrap();
        source
            .update_coach_consent(&[ActivityFacts, Notes], 1)
            .unwrap();
        let conversation = source.create_coach_conversation(Some("Backed up")).unwrap();
        let snapshot = source_root.path().join("snapshot.zip");
        create_snapshot(&source, &snapshot).unwrap();

        let root = tempfile::tempdir().unwrap();
        let destination = LibraryStorage::open(root.path(), "Europe/Madrid").unwrap();
        destination
            .update_coach_consent(&[ActivityFacts, Notes], 1)
            .unwrap();
        let destination_config = destination
            .update_coach_consent(&[ActivityFacts, PlanningContext], 2)
            .unwrap();

        restore_snapshot(&destination, &snapshot).unwrap();

        assert_eq!(destination.coach_config().unwrap(), destination_config);
        assert_eq!(
            destination.coach_conversation(&conversation.id).unwrap(),
            conversation
        );
    }

    #[test]
    fn restore_rejects_replacement_while_destination_coach_run_is_active() {
        let root = tempfile::tempdir().unwrap();
        let destination = LibraryStorage::open(root.path(), "Europe/Madrid").unwrap();
        let snapshot = root.path().join("snapshot.zip");
        create_snapshot(&destination, &snapshot).unwrap();
        let run = begin_coach_run(&destination);

        let error = restore_snapshot(&destination.clone(), &snapshot).unwrap_err();

        assert!(error.to_string().contains("active coach"), "{error}");
        assert_eq!(destination.coach_run(&run.id).unwrap(), run);
    }

    #[test]
    fn restore_interrupts_saved_coach_run_and_abandons_its_pending_proposal() {
        let source_root = tempfile::tempdir().unwrap();
        let source = LibraryStorage::open(source_root.path(), "Europe/Madrid").unwrap();
        let run = begin_coach_run(&source);
        let proposal = source
            .insert_coach_proposal(&NewProposal {
                conversation_id: run.conversation_id.clone(),
                run_id: run.id.clone(),
                rationale: "Add a recovery day".to_owned(),
                base_calendar_revision: 0,
                categories: vec![ConsentCategory::GoalsAndSchedule],
                dataset_revision: 0,
                changes: vec![NewProposalChange {
                    operation: ProposalChangeOperation::Create,
                    plan_id: None,
                    expected_row_revision: None,
                    before_json: None,
                    after_json: Some("{}".to_owned()),
                    reason: "Recovery".to_owned(),
                }],
            })
            .unwrap();
        let snapshot = source_root.path().join("snapshot.zip");
        create_snapshot(&source, &snapshot).unwrap();

        let root = tempfile::tempdir().unwrap();
        let destination = LibraryStorage::open(root.path(), "Europe/Madrid").unwrap();
        restore_snapshot(&destination, &snapshot).unwrap();

        let restored_run = destination.coach_run(&run.id).unwrap();
        assert_eq!(restored_run.status, RunStatus::Interrupted);
        assert!(restored_run.finished_at_utc.is_some());
        let restored_proposal = destination.coach_proposal(&proposal.id).unwrap();
        assert_eq!(restored_proposal.status, ProposalStatus::Abandoned);
        assert!(restored_proposal.reviewed_at_utc.is_some());
        assert_eq!(source.coach_run(&run.id).unwrap().status, RunStatus::Active);
        assert_eq!(
            source.coach_proposal(&proposal.id).unwrap().status,
            ProposalStatus::Pending
        );
    }

    #[cfg(unix)]
    #[test]
    fn committed_cleanup_failure_reports_error_and_preserves_restored_data() {
        use std::os::unix::fs::PermissionsExt;
        let root = tempfile::tempdir().unwrap();
        let storage = LibraryStorage::open(root.path(), "Europe/Madrid").unwrap();
        storage
            .connection()
            .unwrap()
            .execute(
                "UPDATE workspace_state SET dataset_revision = 77 WHERE singleton = 1",
                [],
            )
            .unwrap();
        let snapshot = root.path().join("snapshot.zip");
        create_snapshot(&storage, &snapshot).unwrap();
        storage
            .connection()
            .unwrap()
            .execute(
                "UPDATE workspace_state SET dataset_revision = 42 WHERE singleton = 1",
                [],
            )
            .unwrap();
        let restricted = storage.originals_path().join("restricted");
        fs::create_dir(&restricted).unwrap();
        fs::write(restricted.join("old.fit"), b"old original").unwrap();
        fs::set_permissions(&restricted, fs::Permissions::from_mode(0o500)).unwrap();
        if fs::write(restricted.join("permission-probe"), b"").is_ok() {
            // Elevated users can bypass these permissions, so this fault cannot be induced.
            fs::set_permissions(&restricted, fs::Permissions::from_mode(0o700)).unwrap();
            return;
        }
        let result = restore_snapshot(&storage, &snapshot);
        let marker = root.path().join(".restore-committed").exists();
        let old_original = fs::read(root.path().join("originals.restore-old/restricted/old.fit"));
        let blocked = storage.dataset_revision().is_err();
        fs::set_permissions(
            root.path().join("originals.restore-old/restricted"),
            fs::Permissions::from_mode(0o700),
        )
        .unwrap();

        let error = result.unwrap_err();
        assert!(
            error.to_string().contains("committed") && error.to_string().contains("cleanup"),
            "{error}"
        );
        assert!(marker);
        assert!(blocked);
        assert_eq!(old_original.unwrap(), b"old original");
        storage.recover_pending_restore().unwrap();
        assert_eq!(storage.dataset_revision().unwrap(), 77);
        assert!(!root.path().join(".restore-committed").exists());
    }

    #[test]
    fn direct_restore_recovers_pending_workspace_before_retry() {
        let root = tempfile::tempdir().unwrap();
        let storage = LibraryStorage::open(root.path(), "Europe/Madrid").unwrap();
        storage
            .connection()
            .unwrap()
            .execute(
                "UPDATE workspace_state SET dataset_revision = 77 WHERE singleton = 1",
                [],
            )
            .unwrap();
        let snapshot = root.path().join("snapshot.zip");
        create_snapshot(&storage, &snapshot).unwrap();
        storage
            .connection()
            .unwrap()
            .execute(
                "UPDATE workspace_state SET dataset_revision = 42 WHERE singleton = 1",
                [],
            )
            .unwrap();
        fs::write(storage.originals_path().join("old.fit"), b"old original").unwrap();
        fs::write(root.path().join(".restore-pending"), b"").unwrap();
        fs::rename(
            storage.database_path(),
            root.path().join("library.sqlite3.restore-old"),
        )
        .unwrap();
        fs::rename(
            storage.originals_path(),
            root.path().join("originals.restore-old"),
        )
        .unwrap();

        restore_snapshot(&storage, &snapshot).unwrap();
        assert_eq!(storage.dataset_revision().unwrap(), 77);
        assert!(!storage.originals_path().join("old.fit").exists());
        assert!(!root.path().join(".restore-pending").exists());
    }

    #[test]
    fn direct_restore_rejects_untrusted_recovery_marker_without_changes() {
        let root = tempfile::tempdir().unwrap();
        let storage = LibraryStorage::open(root.path(), "Europe/Madrid").unwrap();
        fs::write(root.path().join(".restore-pending"), b"untrusted").unwrap();
        fs::rename(
            storage.database_path(),
            root.path().join("library.sqlite3.restore-old"),
        )
        .unwrap();
        fs::write(storage.originals_path().join("old.fit"), b"old original").unwrap();
        let error = restore_snapshot(&storage, &root.path().join("missing.zip")).unwrap_err();
        assert!(
            error.to_string().contains("invalid restore marker"),
            "{error}"
        );
        assert_eq!(
            fs::read(root.path().join(".restore-pending")).unwrap(),
            b"untrusted"
        );
        assert!(root.path().join("library.sqlite3.restore-old").is_file());
        assert_eq!(
            fs::read(storage.originals_path().join("old.fit")).unwrap(),
            b"old original"
        );
    }

    #[test]
    fn retrying_invalid_restore_preserves_interrupted_workspace() {
        let root = tempfile::tempdir().unwrap();
        let storage = LibraryStorage::open(root.path(), "Europe/Madrid").unwrap();
        storage
            .connection()
            .unwrap()
            .execute(
                "UPDATE workspace_state SET dataset_revision = 42 WHERE singleton = 1",
                [],
            )
            .unwrap();
        fs::write(storage.originals_path().join("old.fit"), b"old original").unwrap();
        fs::write(root.path().join(".restore-pending"), b"").unwrap();
        fs::rename(
            storage.database_path(),
            root.path().join("library.sqlite3.restore-old"),
        )
        .unwrap();
        fs::rename(
            storage.originals_path(),
            root.path().join("originals.restore-old"),
        )
        .unwrap();

        assert!(restore_snapshot(&storage, &root.path().join("missing.zip")).is_err());
        assert_eq!(storage.dataset_revision().unwrap(), 42);
        assert_eq!(
            fs::read(storage.originals_path().join("old.fit")).unwrap(),
            b"old original"
        );
    }

    #[test]
    fn startup_recovers_marked_database_interrupted_after_first_rename() {
        let root = tempfile::tempdir().unwrap();
        let storage = LibraryStorage::open(root.path(), "Europe/Madrid").unwrap();
        storage
            .connection()
            .unwrap()
            .execute(
                "UPDATE workspace_state SET dataset_revision = 42 WHERE singleton = 1",
                [],
            )
            .unwrap();
        fs::write(storage.originals_path().join("old.fit"), b"old original").unwrap();
        drop(storage);
        fs::rename(
            root.path().join("library.sqlite3"),
            root.path().join("library.sqlite3.restore-old"),
        )
        .unwrap();

        fs::write(root.path().join(".restore-pending"), b"").unwrap();
        let recovered = LibraryStorage::open(root.path(), "Europe/Madrid").unwrap();
        assert_eq!(recovered.dataset_revision().unwrap(), 42);
        assert_eq!(
            fs::read(recovered.originals_path().join("old.fit")).unwrap(),
            b"old original"
        );
    }
}
