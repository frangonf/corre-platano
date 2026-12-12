use std::fs;

use crate::{
    import::queue::{ImportJob, ImportQueue, QueueError},
    storage::LibraryStorage,
};

pub struct LibraryRuntime {
    pub storage: LibraryStorage,
    pub imports: ImportQueue,
}

impl LibraryRuntime {
    pub fn open(storage: LibraryStorage) -> Result<Self, QueueError> {
        let imports = ImportQueue::new(storage.clone());
        imports.recover_interrupted()?;
        Ok(Self { storage, imports })
    }

    pub fn enqueue_unindexed_originals(&self) -> Result<Option<ImportJob>, QueueError> {
        if !self.imports.pending_job_ids()?.is_empty() {
            return Ok(None);
        }
        // One read for the whole startup scan. Opening SQLite for every file
        // made the cost of starting the application depend on connection setup.
        let indexed = {
            let connection = self.storage.connection()?;
            let mut query = connection.prepare("SELECT sha256 FROM original_files")?;
            query
                .query_map([], |row| row.get::<_, String>(0))?
                .collect::<Result<std::collections::HashSet<_>, _>>()?
        };
        let mut inputs = Vec::new();
        for entry in fs::read_dir(self.storage.originals_path())? {
            let entry = entry?;
            let Some(name) = entry.file_name().to_str().map(str::to_owned) else {
                continue;
            };
            let Some(hash) = name.strip_suffix(".fit") else {
                continue;
            };
            if hash.len() != 64 || !hash.bytes().all(|byte| byte.is_ascii_hexdigit()) {
                continue;
            }
            if !indexed.contains(hash) && entry.file_type()?.is_file() {
                inputs.push((name, fs::read(entry.path())?));
            }
        }
        if inputs.is_empty() {
            Ok(None)
        } else {
            self.imports.enqueue_bytes(inputs).map(Some)
        }
    }
}
