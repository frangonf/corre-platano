use std::{
    fmt, fs,
    io::Write as _,
    sync::{Arc, Mutex},
};

use rusqlite::{OptionalExtension as _, params};

use crate::storage::{LibraryStorage, StorageError, now_utc};

use super::service::{FitImportService, ImportFileResult, ImportFileStatus};

const MAX_FIT_BYTES: usize = 32 * 1024 * 1024;
const MAX_BATCH_BYTES: usize = 256 * 1024 * 1024;
const MAX_BATCH_FILES: usize = 256;

#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Deserialize, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub enum ImportJobStatus {
    Queued,
    Running,
    Completed,
    CompletedWithErrors,
    Cancelled,
    Interrupted,
}

impl ImportJobStatus {
    fn parse(value: &str) -> Result<Self, QueueError> {
        match value {
            "queued" => Ok(Self::Queued),
            "running" => Ok(Self::Running),
            "completed" => Ok(Self::Completed),
            "completedWithErrors" => Ok(Self::CompletedWithErrors),
            "cancelled" => Ok(Self::Cancelled),
            "interrupted" => Ok(Self::Interrupted),
            _ => Err(QueueError::new(format!(
                "unknown import job status: {value}"
            ))),
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq, serde::Deserialize, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportJobItem {
    pub ordinal: usize,
    pub source_name: String,
    pub status: String,
    pub error_message: Option<String>,
    #[serde(default)]
    pub activity_ids: Vec<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, serde::Deserialize, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportJob {
    pub id: i64,
    pub status: ImportJobStatus,
    pub total_files: usize,
    pub completed_files: usize,
    pub items: Vec<ImportJobItem>,
}

#[derive(Clone, Debug, PartialEq, Eq, serde::Deserialize, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportProgressEvent {
    pub job_id: i64,
    pub sequence: u64,
    pub file_index: usize,
    pub total_files: usize,
    pub stage: String,
}

#[derive(Debug)]
pub struct QueueError {
    message: String,
}

impl QueueError {
    fn new(message: impl Into<String>) -> Self {
        Self {
            message: message.into(),
        }
    }
}

impl fmt::Display for QueueError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str(&self.message)
    }
}

impl std::error::Error for QueueError {}

impl From<StorageError> for QueueError {
    fn from(error: StorageError) -> Self {
        Self::new(error.to_string())
    }
}

impl From<rusqlite::Error> for QueueError {
    fn from(error: rusqlite::Error) -> Self {
        Self::new(error.to_string())
    }
}

impl From<std::io::Error> for QueueError {
    fn from(error: std::io::Error) -> Self {
        Self::new(error.to_string())
    }
}

#[derive(Clone, Debug)]
pub struct ImportQueue {
    storage: LibraryStorage,
    worker: Arc<Mutex<()>>,
}

impl ImportQueue {
    pub fn new(storage: LibraryStorage) -> Self {
        Self {
            storage,
            worker: Arc::new(Mutex::new(())),
        }
    }

    pub fn enqueue_bytes(&self, inputs: Vec<(String, Vec<u8>)>) -> Result<ImportJob, QueueError> {
        if inputs.is_empty() {
            return Err(QueueError::new("an import job needs at least one FIT file"));
        }
        if inputs.len() > MAX_BATCH_FILES {
            return Err(QueueError::new(
                "FIT batch exceeds the configured file limit",
            ));
        }
        if inputs.iter().any(|(_, bytes)| bytes.len() > MAX_FIT_BYTES) {
            return Err(QueueError::new(
                "FIT file exceeds the configured input limit",
            ));
        }
        let batch_bytes = inputs
            .iter()
            .try_fold(0_usize, |total, (_, bytes)| total.checked_add(bytes.len()));
        if batch_bytes.is_none_or(|bytes| bytes > MAX_BATCH_BYTES) {
            return Err(QueueError::new(
                "FIT batch exceeds the configured input limit",
            ));
        }

        let _mutation = self.storage.mutation_guard()?;
        let mut connection = self.storage.connection()?;
        let transaction = connection.transaction()?;
        let now = now_utc();
        transaction.execute(
            "INSERT INTO import_jobs(status, total_files, created_at_utc)
             VALUES('queued', ?1, ?2)",
            params![
                i64::try_from(inputs.len())
                    .map_err(|_| QueueError::new("too many import files"))?,
                now
            ],
        )?;
        let job_id = transaction.last_insert_rowid();
        let mut staged_paths = Vec::with_capacity(inputs.len());
        let stage_result = (|| -> Result<(), QueueError> {
            for (ordinal, (source_name, bytes)) in inputs.iter().enumerate() {
                let staging_name = format!("{job_id}-{ordinal}.fit");
                let final_path = self.storage.staging_path().join(&staging_name);
                let part_path = self
                    .storage
                    .staging_path()
                    .join(format!("{staging_name}.part"));
                let _ = fs::remove_file(&part_path);
                let mut output = fs::OpenOptions::new()
                    .create_new(true)
                    .write(true)
                    .open(&part_path)?;
                output.write_all(bytes)?;
                output.sync_all()?;
                drop(output);
                fs::rename(&part_path, &final_path)?;
                staged_paths.push(final_path);
                transaction.execute(
                    "INSERT INTO import_job_items(job_id, ordinal, source_name, staging_name, status)
                     VALUES(?1, ?2, ?3, ?4, 'queued')",
                    params![
                        job_id,
                        i64::try_from(ordinal).map_err(|_| QueueError::new("file ordinal is out of range"))?,
                        source_name,
                        staging_name
                    ],
                )?;
            }
            Ok(())
        })();
        if let Err(error) = stage_result {
            for path in staged_paths {
                let _ = fs::remove_file(path);
            }
            return Err(error);
        }
        transaction.commit()?;
        self.job(job_id)?
            .ok_or_else(|| QueueError::new("new import job disappeared"))
    }

    pub fn recover_interrupted(&self) -> Result<(), QueueError> {
        for entry in fs::read_dir(self.storage.staging_path())? {
            let path = entry?.path();
            if path
                .extension()
                .is_some_and(|extension| extension == "part")
            {
                let _ = fs::remove_file(path);
            }
        }
        let mut connection = self.storage.connection()?;
        let transaction = connection.transaction()?;
        transaction.execute(
            "UPDATE import_job_items SET status = 'queued'
             WHERE status IN ('running', 'interrupted')",
            [],
        )?;
        transaction.execute(
            "UPDATE import_jobs SET status = 'queued'
             WHERE status IN ('running', 'interrupted') AND cancel_requested = 0",
            [],
        )?;
        transaction.execute(
            "UPDATE import_jobs SET status = 'interrupted'
             WHERE status IN ('running', 'interrupted') AND cancel_requested = 1",
            [],
        )?;
        transaction.commit()?;
        Ok(())
    }

    pub fn has_active_jobs(&self) -> Result<bool, QueueError> {
        Ok(self.storage.connection()?.query_row(
            "SELECT EXISTS(
                SELECT 1 FROM import_jobs WHERE status IN ('queued', 'running')
             )",
            [],
            |row| row.get(0),
        )?)
    }

    pub fn pending_job_ids(&self) -> Result<Vec<i64>, QueueError> {
        let connection = self.storage.connection()?;
        let mut statement =
            connection.prepare("SELECT id FROM import_jobs WHERE status = 'queued' ORDER BY id")?;
        Ok(statement
            .query_map([], |row| row.get(0))?
            .collect::<Result<Vec<_>, _>>()?)
    }

    pub fn cancel(&self, job_id: i64) -> Result<(), QueueError> {
        let connection = self.storage.connection()?;
        let changed = connection.execute(
            "UPDATE import_jobs SET cancel_requested = 1
             WHERE id = ?1 AND status IN ('queued', 'running', 'interrupted')",
            [job_id],
        )?;
        if changed == 0 {
            return Err(QueueError::new("import job cannot be cancelled"));
        }
        Ok(())
    }

    pub fn run_job(
        &self,
        job_id: i64,
        mut emit: impl FnMut(ImportProgressEvent),
    ) -> Result<(), QueueError> {
        let _worker = self
            .worker
            .lock()
            .map_err(|_| QueueError::new("import worker lock is poisoned"))?;
        let connection = self.storage.connection()?;
        let now = now_utc();
        {
            let _mutation = self.storage.mutation_guard()?;
            connection.execute(
                "UPDATE import_jobs SET status = 'running', started_at_utc = COALESCE(started_at_utc, ?1)
                 WHERE id = ?2 AND status IN ('queued', 'interrupted')",
                params![now, job_id],
            )?;
        }
        let total_files: usize = usize::try_from(connection.query_row(
            "SELECT total_files FROM import_jobs WHERE id = ?1",
            [job_id],
            |row| row.get::<_, i64>(0),
        )?)
        .unwrap_or_default();
        let mut statement = connection.prepare(
            "SELECT ordinal, source_name, staging_name
             FROM import_job_items
             WHERE job_id = ?1 AND status IN ('queued', 'interrupted')
             ORDER BY ordinal",
        )?;
        let pending = statement
            .query_map([job_id], |row| {
                Ok((
                    usize::try_from(row.get::<_, i64>(0)?).unwrap_or_default(),
                    row.get::<_, String>(1)?,
                    row.get::<_, String>(2)?,
                ))
            })?
            .collect::<Result<Vec<_>, _>>()?;
        drop(statement);
        let importer = FitImportService::new(self.storage.clone());
        let mut sequence = 0_u64;
        let mut failed = false;

        for (ordinal, source_name, staging_name) in pending {
            if self.cancel_requested(&connection, job_id)? {
                self.finish_cancelled(&connection, job_id)?;
                sequence += 1;
                emit(ImportProgressEvent {
                    job_id,
                    sequence,
                    file_index: ordinal,
                    total_files,
                    stage: "cancelled".to_string(),
                });
                return Ok(());
            }
            connection.execute(
                "UPDATE import_job_items SET status = 'running' WHERE job_id = ?1 AND ordinal = ?2",
                params![job_id, i64::try_from(ordinal).unwrap_or_default()],
            )?;
            sequence += 1;
            emit(ImportProgressEvent {
                job_id,
                sequence,
                file_index: ordinal,
                total_files,
                stage: "decoding".to_string(),
            });
            let staging_path = self.storage.staging_path().join(&staging_name);
            let decoded = fs::read(&staging_path)
                .map_err(QueueError::from)
                .and_then(|bytes| {
                    importer
                        .decode_bytes(&bytes)
                        .map(|decoded| (bytes, decoded))
                        .map_err(|error| QueueError::new(error.to_string()))
                });
            if decoded.is_ok() && self.cancel_requested(&connection, job_id)? {
                self.finish_cancelled(&connection, job_id)?;
                sequence += 1;
                emit(ImportProgressEvent {
                    job_id,
                    sequence,
                    file_index: ordinal,
                    total_files,
                    stage: "cancelled".to_string(),
                });
                return Ok(());
            }
            let result = decoded.and_then(|(bytes, decoded)| {
                importer
                    .import_decoded(&source_name, &bytes, &decoded)
                    .map_err(|error| QueueError::new(error.to_string()))
            });
            match result {
                Ok(result) => {
                    let status = match result.status {
                        ImportFileStatus::Imported => "imported",
                        ImportFileStatus::ExactDuplicate => "exactDuplicate",
                    };
                    connection.execute(
                        "UPDATE import_job_items
                         SET status = ?1, result_json = ?2, staging_name = NULL
                         WHERE job_id = ?3 AND ordinal = ?4",
                        params![
                            status,
                            serde_json::to_string(&result)
                                .map_err(|error| QueueError::new(error.to_string()))?,
                            job_id,
                            i64::try_from(ordinal).unwrap_or_default()
                        ],
                    )?;
                    let _ = fs::remove_file(staging_path);
                }
                Err(error) => {
                    failed = true;
                    connection.execute(
                        "UPDATE import_job_items
                         SET status = 'failed', error_message = ?1, staging_name = NULL
                         WHERE job_id = ?2 AND ordinal = ?3",
                        params![
                            error.to_string(),
                            job_id,
                            i64::try_from(ordinal).unwrap_or_default()
                        ],
                    )?;
                    let _ = fs::remove_file(staging_path);
                }
            }
            connection.execute(
                "UPDATE import_jobs SET completed_files = completed_files + 1 WHERE id = ?1",
                [job_id],
            )?;
        }

        connection.execute(
            "UPDATE import_jobs SET status = ?1, finished_at_utc = ?2 WHERE id = ?3",
            params![
                if failed {
                    "completedWithErrors"
                } else {
                    "completed"
                },
                now_utc(),
                job_id
            ],
        )?;
        sequence += 1;
        emit(ImportProgressEvent {
            job_id,
            sequence,
            file_index: total_files.saturating_sub(1),
            total_files,
            stage: "completed".to_string(),
        });
        Ok(())
    }

    fn cancel_requested(
        &self,
        connection: &rusqlite::Connection,
        job_id: i64,
    ) -> Result<bool, QueueError> {
        Ok(connection.query_row(
            "SELECT cancel_requested FROM import_jobs WHERE id = ?1",
            [job_id],
            |row| row.get(0),
        )?)
    }

    fn finish_cancelled(
        &self,
        connection: &rusqlite::Connection,
        job_id: i64,
    ) -> Result<(), QueueError> {
        let mut cleanup = connection.prepare(
            "SELECT staging_name FROM import_job_items
             WHERE job_id = ?1 AND status IN ('queued', 'running', 'interrupted')
               AND staging_name IS NOT NULL",
        )?;
        let staging_names = cleanup
            .query_map([job_id], |row| row.get::<_, String>(0))?
            .collect::<Result<Vec<_>, _>>()?;
        drop(cleanup);
        for name in staging_names {
            let _ = fs::remove_file(self.storage.staging_path().join(name));
        }
        connection.execute(
            "UPDATE import_job_items
             SET status = 'cancelled', staging_name = NULL
             WHERE job_id = ?1 AND status IN ('queued', 'running', 'interrupted')",
            [job_id],
        )?;
        connection.execute(
            "UPDATE import_jobs
             SET status = 'cancelled', completed_files = total_files, finished_at_utc = ?1
             WHERE id = ?2",
            params![now_utc(), job_id],
        )?;
        Ok(())
    }

    pub fn job(&self, job_id: i64) -> Result<Option<ImportJob>, QueueError> {
        let connection = self.storage.connection()?;
        let job = connection
            .query_row(
                "SELECT status, total_files, completed_files FROM import_jobs WHERE id = ?1",
                [job_id],
                |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, i64>(1)?,
                        row.get::<_, i64>(2)?,
                    ))
                },
            )
            .optional()?;
        let Some((status, total_files, completed_files)) = job else {
            return Ok(None);
        };
        let mut statement = connection.prepare(
            "SELECT ordinal, source_name, status, error_message, result_json
             FROM import_job_items WHERE job_id = ?1 ORDER BY ordinal",
        )?;
        let items = statement
            .query_map([job_id], |row| {
                Ok(ImportJobItem {
                    ordinal: usize::try_from(row.get::<_, i64>(0)?).unwrap_or_default(),
                    source_name: row.get(1)?,
                    status: row.get(2)?,
                    error_message: row.get(3)?,
                    // Older jobs may lack a readable result. Never guess which workout to open.
                    activity_ids: row
                        .get::<_, Option<String>>(4)?
                        .and_then(|json| serde_json::from_str::<ImportFileResult>(&json).ok())
                        .map(|result| result.activity_ids)
                        .unwrap_or_default(),
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(Some(ImportJob {
            id: job_id,
            status: ImportJobStatus::parse(&status)?,
            total_files: usize::try_from(total_files).unwrap_or_default(),
            completed_files: usize::try_from(completed_files).unwrap_or_default(),
            items,
        }))
    }
}
