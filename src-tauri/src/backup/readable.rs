//! Human-readable data portability. Never include a raw database or provider configuration.
use super::{BackupError, has_active_imports, sha256};
use crate::{
    metrics::report::activity_metrics,
    storage::{LibraryStorage, now_utc},
};
use rusqlite::{Connection, types::ValueRef};
use serde::Serialize;
use serde_json::{Value, json};
use std::{fs, io::Write as _, path::Path};
use zip::{CompressionMethod, ZipWriter, write::SimpleFileOptions};

struct Export {
    archive: ZipWriter<fs::File>,
    entries: Vec<Value>,
}

impl Export {
    fn file(&mut self, name: &str, bytes: &[u8]) -> Result<(), BackupError> {
        self.archive.start_file(
            name,
            SimpleFileOptions::default().compression_method(CompressionMethod::Stored),
        )?;
        self.archive.write_all(bytes)?;
        self.entries
            .push(json!({"path":name,"bytes":bytes.len(),"sha256":sha256(bytes)}));
        Ok(())
    }

    fn json(&mut self, name: &str, value: &impl Serialize) -> Result<(), BackupError> {
        self.file(
            name,
            &serde_json::to_vec_pretty(value).map_err(|e| BackupError::new(e.to_string()))?,
        )
    }
}

// Free text stays exact in JSON. Neutralize formula prefixes in spreadsheet cells.
fn csv_line(output: &mut String, fields: &[&str]) {
    for (index, field) in fields.iter().enumerate() {
        if index > 0 {
            output.push(',');
        }
        output.push('"');
        if field.trim_start().starts_with(['=', '+', '-', '@']) && field.parse::<f64>().is_err() {
            output.push('\'');
        }
        output.push_str(&field.replace('"', "\"\""));
        output.push('"');
    }
    output.push_str("\r\n");
}

// Only call with the fixed list of domain tables below. Do not export job paths,
// provider settings, request caches, undo state or SQLite internals.
fn records(db: &Connection, table: &str) -> Result<Vec<Value>, BackupError> {
    let mut statement = db.prepare(&format!("SELECT * FROM {table} ORDER BY rowid"))?;
    let rows = statement.query_map([], |row| {
        let mut object = serde_json::Map::new();
        for (index, column) in row.as_ref().column_names().enumerate() {
            let value = match row.get_ref(index)? {
                ValueRef::Null => Value::Null,
                ValueRef::Integer(n) => Value::from(n),
                ValueRef::Real(n) => Value::from(n),
                ValueRef::Text(_) => Value::from(row.get::<_, String>(index)?),
                ValueRef::Blob(_) => return Err(rusqlite::Error::InvalidQuery),
            };
            object.insert((*column).into(), value);
        }
        Ok(Value::Object(object))
    })?;
    Ok(rows.collect::<Result<_, _>>()?)
}

pub fn create_readable_export(
    storage: &LibraryStorage,
    destination: &Path,
) -> Result<(), BackupError> {
    write_export(storage, destination, false)
}

// Called only for a single explicitly opted-in readable export.
pub(crate) fn create_export_with_recovery(
    storage: &LibraryStorage,
    destination: &Path,
) -> Result<(), BackupError> {
    write_export(storage, destination, true)
}

fn write_export(
    storage: &LibraryStorage,
    destination: &Path,
    include_recovery: bool,
) -> Result<(), BackupError> {
    let guard = storage.mutation_guard()?;
    let live = storage.connection()?;
    if has_active_imports(&live)? {
        return Err(BackupError::new("wait for active imports before exporting"));
    }
    let work = crate::commands::backup::stage_database(storage.root())?;
    live.backup(
        rusqlite::MAIN_DB,
        work.path().join("library.sqlite3"),
        None::<fn(rusqlite::backup::Progress)>,
    )?;
    drop(live);
    let frozen = LibraryStorage::open(work.path(), "UTC")?;
    let db = frozen.connection()?;
    let mut export = Export {
        archive: ZipWriter::new(fs::File::create_new(destination)?),
        entries: Vec::new(),
    };
    {
        let mut originals = db.prepare(
            "SELECT sha256,storage_name,byte_length FROM original_files ORDER BY sha256",
        )?;
        let mut rows = originals.query([])?;
        while let Some(row) = rows.next()? {
            let hash: String = row.get(0)?;
            let name: String = row.get(1)?;
            if hash.len() != 64
                || !hash.bytes().all(|b| b.is_ascii_hexdigit())
                || name != format!("{hash}.fit")
            {
                return Err(BackupError::new("invalid original file name"));
            }
            let bytes = fs::read(storage.originals_path().join(&name))?;
            if sha256(&bytes) != hash
                || i64::try_from(bytes.len()).ok() != Some(row.get::<_, i64>(2)?)
            {
                return Err(BackupError::new("original file integrity check failed"));
            }
            // The archive keeps the original extension, even though the private
            // object store uses its legacy content-addressed .fit key.
            let parser:String=db.query_row("SELECT COALESCE((SELECT parser_version FROM source_sessions WHERE original_sha256=?1 LIMIT 1),'')",[&hash],|r|r.get(0))?;
            let ext = match parser.as_str() {
                crate::import::phone::VERSION => "jsonl",
                "gpx-1" => "gpx",
                "tcx-1" => "tcx",
                _ => "fit",
            };
            export.file(&format!("originals/{hash}.{ext}"), &bytes)?;
        }
    }
    // Remaining queries and calculations run against the same detached database.
    drop(guard);
    export.file("README.md", b"# CorrePlatano data export\n\nPrivate, unencrypted data. Use a library backup for restore.\n\nThe CSV files summarize active imported sessions and metrics. Empty values mean unavailable. JSON preserves notes, units, quality, provenance and identifiers. See manual_activities.json for manual entries, removed.json for removed activities, plans.json and workout_items.json for workouts. Original workout filenames are SHA-256 digests. Conversation numbers follow conversations.json in order. Map files are separate.\n")?;
    export.json("maps/manifest.json", &super::map_inventory(storage))?;
    let activities = frozen.list_activities()?;
    export.json("activities.json", &activities)?;
    export.json("removed.json", &frozen.list_removed_activities()?)?;
    let mut activity_csv =
        String::from("id,local_date,sport,distance_m,timer_seconds,rpe,note\r\n");
    let mut metrics_csv =
        String::from("activity_id,metric,value,unit,origin,method,version,unavailable_reason\r\n");
    let mut reports = Vec::new();
    for a in &activities {
        csv_line(
            &mut activity_csv,
            &[
                &a.id,
                &a.local_date,
                &a.sport,
                &a.distance_m.map(|n| n.to_string()).unwrap_or_default(),
                &a.timer_seconds.map(|n| n.to_string()).unwrap_or_default(),
                &a.session_rpe.map(|n| n.to_string()).unwrap_or_default(),
                a.note.as_deref().unwrap_or_default(),
            ],
        );
        let input = frozen
            .session_metric_data(&a.id, None)?
            .ok_or_else(|| BackupError::new("missing metric inputs"))?;
        let report = activity_metrics(&input);
        let metrics = [
            &report.average_pace,
            &report.trimp,
            &report.rpe_load,
            &report.cadence,
            &report.efficiency_factor,
            &report.cardiac_cost,
            &report.hr_decoupling,
            &report.fastest_recorded_lap,
            &report.grade,
            &report.gap_pace,
        ];
        for metric in metrics
            .into_iter()
            .chain(&report.reconstructed_distance)
            .chain(&report.duration_efforts)
        {
            csv_line(
                &mut metrics_csv,
                &[
                    &a.id,
                    &metric.metric,
                    &metric.value.map(|n| n.to_string()).unwrap_or_default(),
                    &metric.unit,
                    &format!("{:?}", metric.origin),
                    &metric.provenance.method,
                    &metric.provenance.method_version,
                    metric.unavailable_reason.as_deref().unwrap_or_default(),
                ],
            );
        }
        reports.push(report);
    }
    export.file("activities.csv", activity_csv.as_bytes())?;
    export.file("metrics.csv", metrics_csv.as_bytes())?;
    export.json("metrics.json", &reports)?;
    export.json("activity_records.json", &records(&db, "activities")?)?;
    export.json("source_sessions.json", &records(&db, "source_sessions")?)?;
    if include_recovery {
        let mut query = db.prepare(
            "SELECT local_date,updated_at_utc,entry_json FROM recovery_entries ORDER BY local_date",
        )?;
        let mut rows = query.query([])?;
        let mut entries = Vec::new();
        while let Some(row) = rows.next()? {
            let entry: Value = serde_json::from_str(&row.get::<_, String>(2)?)
                .map_err(|_| BackupError::new("invalid recovery entry"))?;
            entries.push(json!({
                "localDate":row.get::<_,String>(0)?,
                "updatedAtUtc":row.get::<_,i64>(1)?,
                "entry":entry,
            }));
        }
        export.json("recovery.json", &entries)?;
    }
    export.json("profile.json", &frozen.profile_history()?)?;
    export.json("load_seed.json", &frozen.load_seed("unassigned")?)?;
    export.json(
        "method_load_seeds.json",
        &records(&db, "method_load_seeds")?,
    )?;
    for table in [
        "goals",
        "shoes",
        "activity_shoes",
        "tracking_preferences",
        "saved_comparisons",
        "saved_comparison_activities",
        "route_groups",
        "route_group_activities",
        "plans",
        "plan_templates",
        "workout_items",
        "plan_actual_links",
        "execution_prescriptions",
        "execution_reviews",
        "manual_activities",
        "planning_context",
        "activity_sources",
        "source_choices",
    ] {
        export.json(&format!("{table}.json"), &records(&db, table)?)?;
    }
    let conversations = frozen.list_coach_conversations()?;
    export.json("conversations.json", &conversations)?;
    for (index, conversation) in conversations.iter().enumerate() {
        let messages = frozen.list_coach_messages(&conversation.id)?;
        let base = format!("conversations/{:04}", index + 1);
        export.json(&format!("{base}.json"), &messages)?;
        let mut markdown = format!("# Conversation {}\n", index + 1);
        for message in messages {
            markdown.push_str(&format!(
                "\n## {:?} ({:?})\n\n",
                message.role, message.status
            ));
            // Indent untrusted transcript text as literal Markdown, including links/HTML.
            for line in message.content.replace('\r', "\n").split('\n') {
                markdown.push_str("    ");
                markdown.push_str(line);
                markdown.push('\n');
            }
        }
        export.file(&format!("{base}.md"), markdown.as_bytes())?;
    }
    let manifest = json!({"format":"correplatano-readable","version":1,"createdAtUtc":now_utc(),"datasetRevision":frozen.dataset_revision()?,"calendarRevision":frozen.calendar_revision()?,"timezone":frozen.library_timezone()?,"entries":export.entries});
    export.json("manifest.json", &manifest)?;
    export.archive.finish()?.sync_all()?;
    Ok(())
}
