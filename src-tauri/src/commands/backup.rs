use std::{
    fs,
    io::{self, Read as _, Seek as _, Write as _},
    path::Path,
};

use tauri_plugin_fs::{FilePath, FsExt as _, OpenOptions};

use crate::{backup, library::LibraryRuntime};

use crate::{backup::MAX_ARCHIVE_BYTES, encrypted};
use age::secrecy::SecretString;
const STAGING_MARKER: &str = ".corre-snapshot-staging";
const STAGING_MARKER_CONTENTS: &[u8] = b"corre-platano snapshot staging v1\n";

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn failed_archive_write_preserves_previous_backup_and_removes_partial_file() {
        let root = tempfile::tempdir().unwrap();
        let path = root.path().join("library.correplatano-backup");
        fs::write(&path, b"previous backup").unwrap();

        let error = write_local_archive(&path, root.path(), |output| {
            output.write_all(b"partial")?;
            Err(io::ErrorKind::StorageFull.into())
        })
        .unwrap_err();

        assert_eq!(error.kind(), io::ErrorKind::StorageFull);
        assert_eq!(fs::read(&path).unwrap(), b"previous backup");
        assert_eq!(fs::read_dir(root.path()).unwrap().count(), 1);
    }

    #[test]
    fn successful_archive_write_replaces_backup_only_after_writing_finishes() {
        let root = tempfile::tempdir().unwrap();
        let path = root.path().join("library.correplatano-backup");
        fs::write(&path, b"previous backup").unwrap();

        write_local_archive(&path, root.path(), |output| {
            output.write_all(b"new")?;
            assert_eq!(fs::read(&path)?, b"previous backup");
            output.write_all(b" backup")
        })
        .unwrap();

        assert_eq!(fs::read(&path).unwrap(), b"new backup");
    }

    #[cfg(unix)]
    #[test]
    fn replacing_an_archive_keeps_its_symlink_and_permissions() {
        use std::os::unix::fs::PermissionsExt as _;
        let root = tempfile::tempdir().unwrap();
        let other = tempfile::tempdir().unwrap();
        let path = other.path().join("real");
        let link = root.path().join("library.correplatano-backup");
        fs::write(&path, b"previous backup").unwrap();
        fs::set_permissions(&path, fs::Permissions::from_mode(0o640)).unwrap();
        std::os::unix::fs::symlink(&path, &link).unwrap();

        write_local_archive(&link, root.path(), |output| output.write_all(b"new")).unwrap();
        assert!(fs::symlink_metadata(&link).unwrap().is_symlink());
        assert_eq!(fs::read(&path).unwrap(), b"new");
        assert_eq!(
            fs::metadata(&path).unwrap().permissions().mode() & 0o777,
            0o640
        );

        // Renaming must not get around a file the owner made read-only.
        fs::set_permissions(&path, fs::Permissions::from_mode(0o440)).unwrap();
        if fs::OpenOptions::new().write(true).open(&path).is_err() {
            write_local_archive(&link, root.path(), |output| output.write_all(b"newer"))
                .unwrap_err();
            assert_eq!(fs::read(&path).unwrap(), b"new");
        }
    }

    #[cfg(unix)]
    #[test]
    fn existing_archive_is_replaced_in_a_folder_that_allows_no_new_files() {
        use std::os::unix::fs::PermissionsExt as _;
        let root = tempfile::tempdir().unwrap();
        let folder = root.path().join("shared");
        fs::create_dir(&folder).unwrap();
        let path = folder.join("library.correplatano-backup");
        fs::write(&path, b"previous backup").unwrap();
        fs::set_permissions(&folder, fs::Permissions::from_mode(0o500)).unwrap();
        // Root ignores folder permissions, so there is nothing to test there.
        if tempfile::tempfile_in(&folder).is_err() {
            write_local_archive(&path, root.path(), |output| {
                output.write_all(b"partial")?;
                Err(io::ErrorKind::StorageFull.into())
            })
            .unwrap_err();
            assert_eq!(fs::read(&path).unwrap(), b"previous backup");
            write_local_archive(&path, root.path(), |output| output.write_all(b"new")).unwrap();
            assert_eq!(fs::read(&path).unwrap(), b"new");
        }
        fs::set_permissions(&folder, fs::Permissions::from_mode(0o700)).unwrap();
    }

    #[test]
    fn failed_document_write_puts_the_previous_contents_back() {
        let root = tempfile::tempdir().unwrap();
        let path = root.path().join("document");
        fs::write(&path, b"previous backup").unwrap();
        let save = |write: fn(&mut fs::File) -> io::Result<()>| {
            write_document(
                root.path(),
                || fs::File::open(&path),
                || fs::File::create(&path),
                write,
            )
        };

        let error = save(|output| {
            output.write_all(b"partial")?;
            Err(io::ErrorKind::StorageFull.into())
        })
        .unwrap_err();
        assert_eq!(error.kind(), io::ErrorKind::StorageFull);
        assert_eq!(fs::read(&path).unwrap(), b"previous backup");

        save(|output| output.write_all(b"new")).unwrap();
        assert_eq!(fs::read(&path).unwrap(), b"new");
        // The private copy never outlives the call.
        assert_eq!(fs::read_dir(root.path()).unwrap().count(), 1);
    }

    #[cfg(unix)]
    #[test]
    fn document_write_accepts_a_provider_that_streams() {
        let root = tempfile::tempdir().unwrap();
        let (mut reader, writer) = io::pipe().unwrap();
        let writer = std::os::fd::OwnedFd::from(writer);
        write_document(
            root.path(),
            || Err(io::ErrorKind::NotFound.into()),
            || Ok(fs::File::from(writer.try_clone()?)),
            |output| output.write_all(b"backup"),
        )
        .unwrap();
        drop(writer);
        let mut received = String::new();
        reader.read_to_string(&mut received).unwrap();
        assert_eq!(received, "backup");
    }

    #[test]
    fn document_write_reports_when_the_previous_contents_are_lost() {
        let root = tempfile::tempdir().unwrap();
        let path = root.path().join("document");
        fs::write(&path, b"previous backup").unwrap();
        let opened = std::cell::Cell::new(false);
        let error = write_document(
            root.path(),
            || fs::File::open(&path),
            || {
                if opened.replace(true) {
                    return Err(io::ErrorKind::PermissionDenied.into());
                }
                fs::File::create(&path)
            },
            |_| Err(io::ErrorKind::StorageFull.into()),
        )
        .unwrap_err();
        assert!(error.to_string().contains("previous file could not be"));
    }

    #[test]
    fn document_is_untouched_when_its_contents_cannot_be_kept() {
        let root = tempfile::tempdir().unwrap();
        let path = root.path().join("document");
        fs::write(&path, b"previous backup").unwrap();
        write_document(
            &root.path().join("missing"),
            || fs::File::open(&path),
            || panic!("must not truncate the document"),
            |_| Ok(()),
        )
        .unwrap_err();
        assert_eq!(fs::read(&path).unwrap(), b"previous backup");
    }

    #[test]
    fn startup_cleans_owned_staging_but_preserves_unrecognized_directories() {
        let root = tempfile::tempdir().unwrap();
        let storage = crate::storage::LibraryStorage::open(root.path(), "Europe/Madrid").unwrap();
        let first = stage_snapshot(root.path(), &b"private backup"[..]).unwrap();
        let first_path = first.keep();
        let export = create_staging(root.path(), "snapshot-export-").unwrap();
        fs::write(export.path().join("snapshot.tmp"), b"unfinished").unwrap();
        let export_path = export.keep();
        let unknown_contents = create_staging(root.path(), "snapshot-export-").unwrap();
        fs::write(unknown_contents.path().join("precious"), b"keep").unwrap();
        let unknown_path = unknown_contents.keep();
        let other = root.path().join("snapshot-export-user-data");
        fs::create_dir(&other).unwrap();
        fs::write(other.join("precious"), b"do not delete").unwrap();
        let lookalike = root.path().join("snapshot-restore-ABC123");
        fs::create_dir(&lookalike).unwrap();
        fs::write(lookalike.join("snapshot"), b"user data").unwrap();
        let second = crate::storage::LibraryStorage::open(root.path(), "Europe/Madrid").unwrap();
        assert!(
            first_path.exists(),
            "an in-process open must not clean active staging"
        );
        drop(second);
        drop(storage);
        let reopened = crate::storage::LibraryStorage::open(root.path(), "Europe/Madrid").unwrap();
        assert!(!first_path.exists());
        assert!(!export_path.exists());
        assert_eq!(fs::read(unknown_path.join("precious")).unwrap(), b"keep");
        assert_eq!(fs::read(other.join("precious")).unwrap(), b"do not delete");
        assert_eq!(fs::read(lookalike.join("snapshot")).unwrap(), b"user data");
        drop(reopened);
    }

    #[test]
    fn startup_removes_only_disposable_database_copies() {
        let root = tempfile::tempdir().unwrap();
        let db = stage_database(root.path()).unwrap().keep();
        drop(crate::storage::LibraryStorage::open(&db, "UTC").unwrap());
        fs::write(db.join("library.sqlite3-wal"), b"unfinished").unwrap();
        let unknown = stage_database(root.path()).unwrap().keep();
        fs::create_dir(unknown.join("originals")).unwrap();
        fs::write(unknown.join("originals/keep.fit"), b"keep").unwrap();
        let _library = crate::storage::LibraryStorage::open(root.path(), "UTC").unwrap();
        assert!(!db.exists());
        assert_eq!(
            fs::read(unknown.join("originals/keep.fit")).unwrap(),
            b"keep"
        );
    }

    #[test]
    fn overlapping_restore_staging_keeps_each_selected_input() {
        let root = tempfile::tempdir().unwrap();
        let first = stage_snapshot(root.path(), &b"first archive"[..]).unwrap();
        let second = stage_snapshot(root.path(), &b"second archive"[..]).unwrap();
        assert_ne!(first.path(), second.path());
        assert_eq!(
            fs::read(first.path().join("snapshot")).unwrap(),
            b"first archive"
        );
        assert_eq!(
            fs::read(second.path().join("snapshot")).unwrap(),
            b"second archive"
        );
        drop(first);
        assert_eq!(
            fs::read(second.path().join("snapshot")).unwrap(),
            b"second archive"
        );
    }
}

fn create_staging(root: &Path, prefix: &str) -> io::Result<tempfile::TempDir> {
    let temporary = tempfile::Builder::new().prefix(prefix).tempdir_in(root)?;
    fs::write(
        temporary.path().join(STAGING_MARKER),
        STAGING_MARKER_CONTENTS,
    )?;
    Ok(temporary)
}

const DATABASE_STAGING: &str = "snapshot-db-";

pub(crate) fn stage_database(root: &Path) -> io::Result<tempfile::TempDir> {
    create_staging(root, DATABASE_STAGING)
}

fn known_database_entry(child: &fs::DirEntry) -> io::Result<bool> {
    let kind = child.file_type()?;
    let name = child.file_name();
    if kind.is_dir() {
        if name == "originals" {
            for file in fs::read_dir(child.path())? {
                let file = file?;
                if !file.file_type()?.is_file()
                    || !file
                        .file_name()
                        .to_str()
                        .is_some_and(backup::is_original_name)
                {
                    return Ok(false);
                }
            }
            return Ok(true);
        }
        return Ok(name == "import-staging" && fs::read_dir(child.path())?.next().is_none());
    }
    Ok(kind.is_file()
        && [
            STAGING_MARKER,
            ".workspace.lock",
            "library.sqlite3",
            "library.sqlite3-wal",
            "library.sqlite3-shm",
            "library.sqlite3-journal",
        ]
        .iter()
        .any(|allowed| name == *allowed))
}

pub(crate) fn cleanup_abandoned_staging(root: &Path) -> io::Result<()> {
    for entry in fs::read_dir(root)? {
        let entry = entry?;
        let name = entry.file_name();
        let Some(name) = name.to_str() else { continue };
        let suffix = name
            .strip_prefix("snapshot-export-")
            .or_else(|| name.strip_prefix("snapshot-restore-"))
            .or_else(|| name.strip_prefix(DATABASE_STAGING));
        if !suffix.is_some_and(|value| {
            value.len() == 6 && value.bytes().all(|byte| byte.is_ascii_alphanumeric())
        }) || !entry.file_type()?.is_dir()
        {
            continue;
        }
        let path = entry.path();
        let marker = path.join(STAGING_MARKER);
        if !fs::symlink_metadata(&marker).is_ok_and(|metadata| {
            metadata.file_type().is_file() && metadata.len() == STAGING_MARKER_CONTENTS.len() as u64
        }) || fs::read(&marker).ok().as_deref() != Some(STAGING_MARKER_CONTENTS)
        {
            continue;
        }
        let mut safe = true;
        for child in fs::read_dir(&path)? {
            let child = child?;
            let known = if name.starts_with(DATABASE_STAGING) {
                known_database_entry(&child)?
            } else {
                child.file_type()?.is_file()
                    && [STAGING_MARKER, "snapshot", "snapshot.tmp"]
                        .iter()
                        .any(|name| child.file_name() == *name)
            };
            if !known {
                safe = false;
                break;
            }
        }
        if safe {
            fs::remove_dir_all(path)?;
        }
    }
    Ok(())
}

fn stage_snapshot(root: &Path, mut input: impl io::Read) -> io::Result<tempfile::TempDir> {
    let temporary = create_staging(root, "snapshot-restore-")?;
    let mut output = fs::File::create(temporary.path().join("snapshot"))?;
    let copied = io::copy(&mut (&mut input).take(MAX_ARCHIVE_BYTES + 1), &mut output)?;
    if copied > MAX_ARCHIVE_BYTES {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "snapshot exceeds the configured input limit",
        ));
    }
    output.sync_all()?;
    Ok(temporary)
}

#[tauri::command]
pub async fn create_library_snapshot(
    app: tauri::AppHandle,
    library: tauri::State<'_, LibraryRuntime>,
    destination: FilePath,
) -> Result<(), String> {
    write_archive(app, library, destination, backup::create_snapshot, None).await
}

#[tauri::command]
pub async fn create_encrypted_snapshot(
    app: tauri::AppHandle,
    library: tauri::State<'_, LibraryRuntime>,
    destination: FilePath,
    passphrase: String,
) -> Result<(), String> {
    write_archive(
        app,
        library,
        destination,
        backup::create_snapshot,
        Some(encrypted::secret(passphrase)?),
    )
    .await
}

#[tauri::command]
pub async fn export_library(
    app: tauri::AppHandle,
    library: tauri::State<'_, LibraryRuntime>,
    destination: FilePath,
    include_recovery: Option<bool>,
) -> Result<(), String> {
    write_archive(
        app,
        library,
        destination,
        if include_recovery == Some(true) {
            backup::create_export_with_recovery
        } else {
            backup::create_readable_export
        },
        None,
    )
    .await
}

fn write_local_archive(
    destination: &Path,
    staging: &Path,
    write: impl FnOnce(&mut fs::File) -> io::Result<()>,
) -> io::Result<()> {
    // Replace the file behind a link, not the link.
    let destination = &fs::canonicalize(destination).unwrap_or_else(|_| destination.to_owned());
    // Opening for writing also stops a rename from replacing a read-only file.
    let permissions = match fs::OpenOptions::new().write(true).open(destination) {
        Ok(existing) => Some(existing.metadata()?.permissions()),
        Err(error) if error.kind() == io::ErrorKind::NotFound => None,
        Err(error) => return Err(error),
    };
    let parent = destination.parent().ok_or(io::ErrorKind::InvalidInput)?;
    let mut temporary = match tempfile::NamedTempFile::new_in(parent) {
        // The folder can allow changes to this file but no new ones.
        Err(error) if error.kind() == io::ErrorKind::PermissionDenied && permissions.is_some() => {
            return write_document(
                staging,
                || fs::File::open(destination),
                || fs::File::create(destination),
                write,
            );
        }
        result => result?,
    };
    write(temporary.as_file_mut())?;
    if let Some(permissions) = permissions {
        temporary.as_file().set_permissions(permissions)?;
    }
    temporary.as_file().sync_all()?;
    temporary.persist(destination)?;
    Ok(())
}

// Android can accept every byte and only then fail to store them. Confirm they
// reached the storage. A provider that streams has nothing to sync.
fn sync_document(document: &fs::File) -> io::Result<()> {
    document.sync_all().or_else(|error| match error.kind() {
        io::ErrorKind::InvalidInput | io::ErrorKind::Unsupported => Ok(()),
        _ => Err(error),
    })
}

// A document provider grants one file, so nothing can be renamed over it. Keep
// its contents in private storage and put them back if the write fails.
fn write_document(
    staging: &Path,
    read: impl FnOnce() -> io::Result<fs::File>,
    truncate: impl Fn() -> io::Result<fs::File>,
    write: impl FnOnce(&mut fs::File) -> io::Result<()>,
) -> io::Result<()> {
    // Some providers cannot read a document that was only just created.
    let previous = match read() {
        Ok(mut document) => {
            let mut copy = tempfile::tempfile_in(staging)?;
            (io::copy(&mut document, &mut copy)? > 0).then_some(copy)
        }
        Err(_) => None,
    };
    let written = truncate().and_then(|mut output| {
        write(&mut output)?;
        sync_document(&output)
    });
    let Err(error) = written else {
        return Ok(());
    };
    if let Some(mut previous) = previous {
        previous
            .rewind()
            .and_then(|()| {
                let mut output = truncate()?;
                io::copy(&mut previous, &mut output)?;
                sync_document(&output)
            })
            .map_err(|lost| {
                io::Error::new(
                    error.kind(),
                    format!("{error}; the previous file could not be put back: {lost}"),
                )
            })?;
    }
    Err(error)
}

async fn write_archive(
    app: tauri::AppHandle,
    library: tauri::State<'_, LibraryRuntime>,
    destination: FilePath,
    create: fn(&crate::storage::LibraryStorage, &Path) -> Result<(), backup::BackupError>,
    pass: Option<SecretString>,
) -> Result<(), String> {
    if library
        .imports
        .has_active_jobs()
        .map_err(|error| error.to_string())?
    {
        return Err("wait for active FIT imports before writing an archive".to_string());
    }
    let temporary = create_staging(library.storage.root(), "snapshot-export-")
        .map_err(|error| format!("could not stage snapshot: {error}"))?;
    let storage = library.storage.clone();
    let temporary = tauri::async_runtime::spawn_blocking(move || {
        create(&storage, &temporary.path().join("snapshot"))?;
        Ok::<_, backup::BackupError>(temporary)
    })
    .await
    .map_err(|error| format!("snapshot task failed: {error}"))?
    .map_err(|error| error.to_string())?;

    let storage = library.storage.clone();
    tauri::async_runtime::spawn_blocking(move || -> io::Result<()> {
        let _storage = storage;
        let mut input = fs::File::open(temporary.path().join("snapshot"))?;
        let write = |output: &mut fs::File| {
            if let Some(password) = pass {
                return encrypted::seal(input, output, password);
            }
            io::copy(&mut input, output)?;
            output.flush()
        };
        match destination {
            FilePath::Path(path) => write_local_archive(&path, temporary.path(), write),
            #[cfg(desktop)]
            FilePath::Url(url) if url.scheme() == "file" => {
                let path = url
                    .to_file_path()
                    .map_err(|_| io::ErrorKind::InvalidInput)?;
                write_local_archive(&path, temporary.path(), write)
            }
            uri => write_document(
                temporary.path(),
                || {
                    let mut options = OpenOptions::new();
                    options.read(true);
                    app.fs().open(uri.clone(), options)
                },
                || {
                    let mut options = OpenOptions::new();
                    options.write(true).create(true).truncate(true);
                    app.fs().open(uri.clone(), options)
                },
                write,
            ),
        }
    })
    .await
    .map_err(|error| format!("snapshot copy task failed: {error}"))?
    .map_err(|error| format!("could not write snapshot: {error}"))
}

#[tauri::command]
pub async fn restore_library_snapshot(
    app: tauri::AppHandle,
    library: tauri::State<'_, LibraryRuntime>,
    source: FilePath,
) -> Result<(), String> {
    restore(app, library, source, None).await
}

#[tauri::command]
pub async fn restore_encrypted_snapshot(
    app: tauri::AppHandle,
    library: tauri::State<'_, LibraryRuntime>,
    source: FilePath,
    passphrase: String,
) -> Result<(), String> {
    restore(app, library, source, Some(encrypted::secret(passphrase)?)).await
}

#[tauri::command]
pub async fn check_library_snapshot(
    app: tauri::AppHandle,
    library: tauri::State<'_, LibraryRuntime>,
    source: FilePath,
    passphrase: Option<String>,
) -> Result<i64, String> {
    let pass = passphrase.map(encrypted::secret).transpose()?;
    let storage = library.storage.clone();
    let mut options = OpenOptions::new();
    options.read(true);
    let file = app
        .fs()
        .open(source, options)
        .map_err(|_| "Cannot read backup")?;
    tauri::async_runtime::spawn_blocking(move || -> Result<i64, backup::BackupError> {
        let tmp = match pass {
            Some(secret) => stage_snapshot(storage.root(), encrypted::open(file, secret)?)?,
            None => stage_snapshot(storage.root(), file)?,
        };
        backup::check_snapshot(storage.root(), &tmp.path().join("snapshot"))
    })
    .await
    .map_err(|_| "Backup check interrupted")?
    .map_err(|_| "Backup check failed".to_owned())
}

async fn restore(
    app: tauri::AppHandle,
    library: tauri::State<'_, LibraryRuntime>,
    source: FilePath,
    pass: Option<SecretString>,
) -> Result<(), String> {
    let storage = library.storage.clone();
    let guard = crate::nearby::begin_sync_or_restore()?;
    let guard = tauri::async_runtime::spawn_blocking(move || {
        storage.recover_pending_restore().map(|()| guard)
    })
    .await
    .map_err(|error| format!("restore recovery task failed: {error}"))?
    .map_err(|error| error.to_string())?;
    if library
        .imports
        .has_active_jobs()
        .map_err(|error| error.to_string())?
    {
        return Err("cancel or finish active FIT imports before restoring a snapshot".to_string());
    }
    let mut options = OpenOptions::new();
    options.read(true);
    let input = app
        .fs()
        .open(source, options)
        .map_err(|error| format!("could not read snapshot: {error}"))?;
    let staging_storage = library.storage.clone();
    let temporary = tauri::async_runtime::spawn_blocking(move || match pass {
        Some(password) => stage_snapshot(staging_storage.root(), encrypted::open(input, password)?),
        None => stage_snapshot(staging_storage.root(), input),
    })
    .await
    .map_err(|error| format!("snapshot copy task failed: {error}"))?
    .map_err(|error| format!("could not stage snapshot: {error}"))?;

    let storage = library.storage.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = guard;
        backup::restore_snapshot(&storage, &temporary.path().join("snapshot"))
    })
    .await
    .map_err(|error| format!("restore task failed: {error}"))?
    .map_err(|error| error.to_string())
}
