use std::{
    fmt,
    fs::{self, OpenOptions},
    io::Write as _,
};

use rusqlite::{OptionalExtension as _, params};

use crate::{
    planner::PlannerInverse,
    storage::{LibraryStorage, StorageError, now_utc},
};

use super::fit::{DecodedFit, DecodedSession, decode_fit};

#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Deserialize, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub enum ImportFileStatus {
    Imported,
    ExactDuplicate,
}

#[derive(Clone, Debug, PartialEq, Eq, serde::Deserialize, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportFileResult {
    pub status: ImportFileStatus,
    pub dataset_revision: i64,
    pub activity_ids: Vec<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, serde::Deserialize, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReplaceManualWithFitResult {
    pub activity_id: String,
    pub source_session_id: String,
    pub dataset_revision: i64,
    pub calendar_revision: i64,
}

#[derive(Debug)]
pub struct ImportError {
    message: String,
}

impl ImportError {
    fn new(message: impl Into<String>) -> Self {
        Self {
            message: message.into(),
        }
    }
}

impl fmt::Display for ImportError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str(&self.message)
    }
}

impl std::error::Error for ImportError {}

impl From<StorageError> for ImportError {
    fn from(error: StorageError) -> Self {
        Self::new(error.to_string())
    }
}

impl From<rusqlite::Error> for ImportError {
    fn from(error: rusqlite::Error) -> Self {
        Self::new(error.to_string())
    }
}

impl From<std::io::Error> for ImportError {
    fn from(error: std::io::Error) -> Self {
        Self::new(error.to_string())
    }
}

#[derive(Clone, Debug)]
pub struct FitImportService {
    storage: LibraryStorage,
}

impl FitImportService {
    pub fn new(storage: LibraryStorage) -> Self {
        Self { storage }
    }

    pub fn import_bytes(
        &self,
        source_name: &str,
        bytes: &[u8],
    ) -> Result<ImportFileResult, ImportError> {
        let decoded = self.decode_bytes(bytes)?;
        self.import_decoded(source_name, bytes, &decoded)
    }

    #[allow(clippy::too_many_arguments)]
    pub fn replace_manual_with_fit(
        &self,
        manual_activity_id: &str,
        expected_manual_revision: i64,
        source_name: &str,
        bytes: &[u8],
        selected_session_ordinal: usize,
        expected_calendar_revision: i64,
        idempotency_key: &str,
    ) -> Result<ReplaceManualWithFitResult, ImportError> {
        let key = idempotency_key.trim();
        if key.is_empty() || key.chars().count() > 200 {
            return Err(ImportError::new("idempotency key is invalid"));
        }
        let decoded = self.decode_bytes(bytes)?;
        if !decoded
            .sessions
            .iter()
            .any(|session| session.ordinal == selected_session_ordinal)
        {
            return Err(ImportError::new("selected FIT session does not exist"));
        }
        let request_json = serde_json::to_string(&(
            manual_activity_id,
            expected_manual_revision,
            source_name,
            &decoded.sha256,
            selected_session_ordinal,
            expected_calendar_revision,
        ))
        .map_err(|error| ImportError::new(error.to_string()))?;
        let _guard = self.storage.mutation_guard()?;
        let (original_created, original_path) = self.install_original(&decoded, bytes)?;
        let result = (|| {
            let mut connection = self.storage.connection()?;
            let transaction =
                connection.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
            if let Some((stored_request, response)) = transaction
                .query_row(
                    "SELECT request_json, response_json FROM planner_idempotency
                     WHERE idempotency_key = ?1 AND operation = 'replaceManualWithFit'",
                    [key],
                    |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)),
                )
                .optional()?
            {
                if stored_request != request_json {
                    return Err(ImportError::new(
                        "idempotency key was already used for a different request",
                    ));
                }
                return serde_json::from_str(&response)
                    .map_err(|error| ImportError::new(error.to_string()));
            }
            let calendar_revision: i64 = transaction.query_row(
                "SELECT calendar_revision FROM calendar_state WHERE singleton = 1",
                [],
                |row| row.get(0),
            )?;
            if calendar_revision != expected_calendar_revision {
                return Err(ImportError::new("calendar changed since it was loaded"));
            }
            let (note, session_rpe, shoe_id, manual_sport): (
                Option<String>,
                Option<i64>,
                Option<String>,
                String,
            ) = transaction
                .query_row(
                    "SELECT m.note, m.session_rpe, m.shoe_id, m.sport
                         FROM manual_activities m
                         WHERE m.id = ?1 AND m.row_revision = ?2
                           AND m.removed = 0 AND m.replaced = 0",
                    params![manual_activity_id, expected_manual_revision],
                    |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
                )
                .optional()?
                .ok_or_else(|| ImportError::new("manual activity changed since it was loaded"))?;
            let selected_session = decoded
                .sessions
                .iter()
                .find(|session| session.ordinal == selected_session_ordinal)
                .expect("selected session was validated before mutation");
            if !selected_session.sport.eq_ignore_ascii_case(&manual_sport) {
                return Err(ImportError::new(
                    "selected FIT session sport must match the manual activity",
                ));
            }
            for session in &decoded.sessions {
                let source_session_id = format!("{}:{}", decoded.sha256, session.ordinal);
                let linked: bool = transaction.query_row(
                    "SELECT EXISTS(SELECT 1 FROM activity_sources WHERE source_session_id = ?1)",
                    [&source_session_id],
                    |row| row.get(0),
                )?;
                if linked {
                    return Err(ImportError::new(
                        "a FIT session is already attached to another activity",
                    ));
                }
            }
            let now = now_utc();
            let current_dataset_revision: i64 = transaction.query_row(
                "SELECT dataset_revision FROM workspace_state WHERE singleton = 1",
                [],
                |row| row.get(0),
            )?;
            let dataset_revision = current_dataset_revision + 1;
            transaction.execute(
                "INSERT OR IGNORE INTO original_files(
                    sha256, byte_length, storage_name, source_name, manufacturer, product_name,
                    first_imported_at_utc
                 ) VALUES(?1, ?2, ?3, ?4, ?5, ?6, ?7)",
                params![
                    decoded.sha256,
                    i64::try_from(decoded.bytes)
                        .map_err(|_| ImportError::new("FIT size is out of range"))?,
                    format!("{}.fit", decoded.sha256),
                    source_name,
                    decoded.manufacturer,
                    decoded.product_name,
                    now,
                ],
            )?;
            let mut activity_ids = Vec::with_capacity(decoded.sessions.len());
            let mut selected_source_session_id = String::new();
            for session in &decoded.sessions {
                let source_session_id = format!("{}:{}", decoded.sha256, session.ordinal);
                let source_exists: bool = transaction.query_row(
                    "SELECT EXISTS(SELECT 1 FROM source_sessions WHERE id = ?1)",
                    [&source_session_id],
                    |row| row.get(0),
                )?;
                if !source_exists {
                    self.insert_session(&transaction, &source_session_id, &decoded, session)?;
                }
                let is_selected = session.ordinal == selected_session_ordinal;
                let activity_id = if is_selected {
                    selected_source_session_id.clone_from(&source_session_id);
                    manual_activity_id.to_owned()
                } else {
                    format!("fit:{source_session_id}")
                };
                let semantic_matches = semantic_matches(&transaction, &decoded.sha256, session)?;
                transaction.execute(
                    "INSERT INTO activities(
                        id, selected_source_session_id, note, session_rpe, duplicate_status,
                        created_at_utc, updated_at_utc
                     ) VALUES(?1, ?2, ?3, ?4, ?5, ?6, ?6)",
                    params![
                        activity_id,
                        source_session_id,
                        if is_selected { note.as_deref() } else { None },
                        if is_selected { session_rpe } else { None },
                        if semantic_matches.is_empty() {
                            "clear"
                        } else {
                            "needs_review"
                        },
                        now,
                    ],
                )?;
                transaction.execute(
                    "INSERT INTO activity_sources(activity_id, source_session_id, linked_at_utc)
                     VALUES(?1, ?2, ?3)",
                    params![activity_id, source_session_id, now],
                )?;
                transaction.execute(
                    "INSERT INTO source_choices(
                        activity_id, source_session_id, chosen_at_utc, dataset_revision
                     ) VALUES(?1, ?2, ?3, ?4)",
                    params![activity_id, source_session_id, now, dataset_revision],
                )?;
                if is_selected {
                    transaction.execute(
                        "DELETE FROM activity_shoes WHERE activity_id = ?1",
                        [&activity_id],
                    )?;
                    if let Some(shoe_id) = shoe_id.as_deref() {
                        transaction.execute(
                            "INSERT INTO activity_shoes(activity_id, shoe_id, assigned_at_utc)
                             VALUES(?1, ?2, ?3)",
                            params![activity_id, shoe_id, now],
                        )?;
                    }
                }
                for existing_activity_id in semantic_matches {
                    transaction.execute(
                        "INSERT INTO semantic_duplicate_candidates(
                            existing_activity_id, candidate_activity_id, evidence_json, created_at_utc
                         ) VALUES(?1, ?2, ?3, ?4)",
                        params![
                            existing_activity_id,
                            activity_id,
                            serde_json::json!({
                                "version": "semantic-duplicate-1",
                                "sameStartTime": true,
                                "sameSport": true,
                                "summaryWithinTolerance": true
                            })
                            .to_string(),
                            now,
                        ],
                    )?;
                }
                activity_ids.push(activity_id);
            }
            let changed = transaction.execute(
                "UPDATE manual_activities
                 SET replaced = 1, row_revision = row_revision + 1, updated_at_utc = ?1
                 WHERE id = ?2 AND row_revision = ?3 AND removed = 0 AND replaced = 0",
                params![now, manual_activity_id, expected_manual_revision],
            )?;
            if changed == 0 {
                return Err(ImportError::new(
                    "manual activity changed since it was loaded",
                ));
            }
            transaction.execute(
                "UPDATE workspace_state SET dataset_revision = ?1, updated_at_utc = ?2
                 WHERE singleton = 1",
                params![dataset_revision, now],
            )?;
            let next_calendar_revision = calendar_revision + 1;
            transaction.execute(
                "UPDATE calendar_state SET calendar_revision = ?1, updated_at_utc = ?2
                 WHERE singleton = 1",
                params![next_calendar_revision, now],
            )?;
            let response = ReplaceManualWithFitResult {
                activity_id: manual_activity_id.to_owned(),
                source_session_id: selected_source_session_id,
                dataset_revision,
                calendar_revision: next_calendar_revision,
            };
            let response_json = serde_json::to_string(&response)
                .map_err(|error| ImportError::new(error.to_string()))?;
            let inverse_json = serde_json::to_string(&PlannerInverse::RevertFitReplacement {
                manual_activity_id: manual_activity_id.to_owned(),
                expected_manual_revision: expected_manual_revision + 1,
                fit_activity_ids: activity_ids,
            })
            .map_err(|error| ImportError::new(error.to_string()))?;
            transaction.execute(
                "INSERT INTO planner_idempotency(
                    idempotency_key, operation, request_json, response_json, inverse_json,
                    created_at_utc
                 ) VALUES(?1, 'replaceManualWithFit', ?2, ?3, ?4, ?5)",
                params![key, request_json, response_json, inverse_json, now],
            )?;
            transaction.commit()?;
            Ok(response)
        })();
        if result.is_err() && original_created {
            let _ = fs::remove_file(original_path);
        }
        result
    }

    pub fn decode_bytes(&self, bytes: &[u8]) -> Result<DecodedFit, ImportError> {
        let timezone = self.storage.library_timezone()?;
        let input = bytes.strip_prefix(&[0xEF, 0xBB, 0xBF]).unwrap_or(bytes);
        // Unindexed original recovery also replays sealed, app-native journals.
        if input.starts_with(br#"{"event":"start","#) {
            return super::phone::decode(bytes).map_err(ImportError::new);
        }
        if input.trim_ascii_start().starts_with(b"<") {
            return super::xml::decode(bytes, &timezone).map_err(ImportError::new);
        }
        decode_fit(bytes, &timezone).map_err(|error| ImportError::new(error.to_string()))
    }

    pub fn import_decoded(
        &self,
        source_name: &str,
        bytes: &[u8],
        decoded: &DecodedFit,
    ) -> Result<ImportFileResult, ImportError> {
        let _guard = self.storage.mutation_guard()?;
        let (original_created, original_path) = self.install_original(decoded, bytes)?;
        let result = self.persist(source_name, decoded);
        if result.is_err() && original_created {
            let _ = fs::remove_file(original_path);
        }
        result
    }

    fn install_original(
        &self,
        decoded: &DecodedFit,
        bytes: &[u8],
    ) -> Result<(bool, std::path::PathBuf), ImportError> {
        let destination = self
            .storage
            .originals_path()
            .join(format!("{}.fit", decoded.sha256));
        if destination.exists() {
            if fs::read(&destination)? != bytes {
                return Err(ImportError::new(
                    "retained original does not match its SHA-256 identity",
                ));
            }
            return Ok((false, destination));
        }

        let temporary = self
            .storage
            .originals_path()
            .join(format!(".{}.tmp", decoded.sha256));
        let _ = fs::remove_file(&temporary);
        let mut output = OpenOptions::new()
            .create_new(true)
            .write(true)
            .open(&temporary)?;
        if let Err(error) = output.write_all(bytes).and_then(|()| output.sync_all()) {
            drop(output);
            let _ = fs::remove_file(&temporary);
            return Err(error.into());
        }
        drop(output);
        if let Err(error) = fs::rename(&temporary, &destination) {
            let _ = fs::remove_file(&temporary);
            return Err(error.into());
        }
        Ok((true, destination))
    }

    fn persist(
        &self,
        source_name: &str,
        decoded: &DecodedFit,
    ) -> Result<ImportFileResult, ImportError> {
        let mut connection = self.storage.connection()?;
        let transaction =
            connection.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        let now = now_utc();
        let current_revision: i64 = transaction.query_row(
            "SELECT dataset_revision FROM workspace_state WHERE singleton = 1",
            [],
            |row| row.get(0),
        )?;
        let existing_activity_ids = {
            let mut statement = transaction.prepare(
                "SELECT a.id
                 FROM activity_sources link
                 JOIN activities a ON a.id = link.activity_id
                 JOIN source_sessions s ON s.id = link.source_session_id
                 WHERE s.original_sha256 = ?1 AND a.library_status = 'active'
                 ORDER BY s.session_ordinal",
            )?;
            statement
                .query_map([&decoded.sha256], |row| row.get::<_, String>(0))?
                .collect::<Result<Vec<_>, _>>()?
        };
        if !existing_activity_ids.is_empty() {
            if existing_activity_ids.len() != decoded.sessions.len() {
                return Err(ImportError::new(
                    "existing FIT import has an incomplete source-session set",
                ));
            }
            return Ok(ImportFileResult {
                status: ImportFileStatus::ExactDuplicate,
                dataset_revision: current_revision,
                activity_ids: existing_activity_ids,
            });
        }
        let next_revision = current_revision + 1;

        transaction.execute(
            "INSERT OR IGNORE INTO original_files(
                sha256, byte_length, storage_name, source_name, manufacturer, product_name, first_imported_at_utc
             ) VALUES(?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            params![
                decoded.sha256,
                i64::try_from(decoded.bytes).map_err(|_| ImportError::new("FIT size is out of range"))?,
                format!("{}.fit", decoded.sha256),
                source_name,
                decoded.manufacturer,
                decoded.product_name,
                now,
            ],
        )?;

        let mut activity_ids = Vec::with_capacity(decoded.sessions.len());
        for session in &decoded.sessions {
            let source_session_id = format!("{}:{}", decoded.sha256, session.ordinal);
            let activity_id = format!("fit:{source_session_id}");
            let semantic_matches = semantic_matches(&transaction, &decoded.sha256, session)?;
            let source_exists: bool = transaction.query_row(
                "SELECT EXISTS(SELECT 1 FROM source_sessions WHERE id = ?1)",
                [&source_session_id],
                |row| row.get(0),
            )?;
            if !source_exists {
                self.insert_session(&transaction, &source_session_id, decoded, session)?;
            }
            transaction.execute(
                "INSERT INTO activities(
                    id, selected_source_session_id, duplicate_status, created_at_utc, updated_at_utc
                 ) VALUES(?1, ?2, ?3, ?4, ?4)",
                params![
                    activity_id,
                    source_session_id,
                    if semantic_matches.is_empty() {
                        "clear"
                    } else {
                        "needs_review"
                    },
                    now
                ],
            )?;
            transaction.execute(
                "INSERT INTO activity_sources(activity_id, source_session_id, linked_at_utc)
                 VALUES(?1, ?2, ?3)",
                params![activity_id, source_session_id, now],
            )?;
            transaction.execute(
                "INSERT INTO source_choices(activity_id, source_session_id, chosen_at_utc, dataset_revision)
                 VALUES(?1, ?2, ?3, ?4)",
                params![activity_id, source_session_id, now, next_revision],
            )?;
            for existing_activity_id in semantic_matches {
                transaction.execute(
                    "INSERT INTO semantic_duplicate_candidates(
                        existing_activity_id, candidate_activity_id, evidence_json, created_at_utc
                     ) VALUES(?1, ?2, ?3, ?4)",
                    params![
                        existing_activity_id,
                        activity_id,
                        serde_json::json!({
                            "version": "semantic-duplicate-1",
                            "sameStartTime": true,
                            "sameSport": true,
                            "summaryWithinTolerance": true
                        })
                        .to_string(),
                        now
                    ],
                )?;
            }
            activity_ids.push(activity_id);
        }

        transaction.execute(
            "UPDATE workspace_state
             SET dataset_revision = ?1, updated_at_utc = ?2
             WHERE singleton = 1",
            params![next_revision, now],
        )?;
        transaction.commit()?;

        Ok(ImportFileResult {
            status: ImportFileStatus::Imported,
            dataset_revision: next_revision,
            activity_ids,
        })
    }

    fn insert_session(
        &self,
        transaction: &rusqlite::Transaction<'_>,
        source_session_id: &str,
        decoded: &DecodedFit,
        session: &DecodedSession,
    ) -> Result<(), ImportError> {
        transaction.execute(
            "INSERT INTO source_sessions(
                id, original_sha256, session_ordinal, message_index, parser_version,
                start_time_utc, end_time_utc, local_date, local_date_source_json,
                sport, sub_sport, distance_m, timer_seconds, elapsed_seconds, moving_seconds,
                source_avg_speed_mps, avg_heart_rate_bpm, max_heart_rate_bpm,
                calories, total_ascent_m, total_descent_m, raw_avg_cadence,
                raw_max_cadence, raw_fields_json
             ) VALUES(
                ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12,
                ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21, ?22, ?23, ?24
             )",
            params![
                source_session_id,
                decoded.sha256,
                i64::try_from(session.ordinal)
                    .map_err(|_| ImportError::new("session ordinal is out of range"))?,
                session.message_index,
                decoded.parser_version,
                session.start_time_utc,
                session.end_time_utc,
                session.local_date,
                serde_json::to_string(&session.local_date_source)
                    .map_err(|error| ImportError::new(error.to_string()))?,
                session.sport,
                session.sub_sport,
                session.distance_m,
                session.timer_seconds,
                session.elapsed_seconds,
                session.moving_seconds,
                session.source_avg_speed_mps,
                session.avg_heart_rate_bpm,
                session.max_heart_rate_bpm,
                session.calories,
                session.total_ascent_m,
                session.total_descent_m,
                session.raw_avg_cadence,
                session.raw_max_cadence,
                session.raw_fields_json,
            ],
        )?;

        {
            let mut statement = transaction.prepare(
                "INSERT INTO laps(
                    source_session_id, ordinal, message_index, start_time_utc, end_time_utc,
                    distance_m, timer_seconds, elapsed_seconds, avg_speed_mps,
                    avg_heart_rate_bpm, trigger, raw_fields_json
                 ) VALUES(?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)",
            )?;
            for lap in &session.laps {
                statement.execute(params![
                    source_session_id,
                    i64::try_from(lap.ordinal)
                        .map_err(|_| ImportError::new("lap ordinal is out of range"))?,
                    lap.message_index,
                    lap.start_time_utc,
                    lap.end_time_utc,
                    lap.distance_m,
                    lap.timer_seconds,
                    lap.elapsed_seconds,
                    lap.avg_speed_mps,
                    lap.avg_heart_rate_bpm,
                    lap.trigger,
                    lap.raw_fields_json,
                ])?;
            }
        }
        {
            let mut statement = transaction.prepare(
                "INSERT INTO samples(
                    source_session_id, ordinal, timestamp_utc, heart_rate_bpm, speed_mps,
                    raw_cadence, altitude_m, position_lat_semicircles,
                    position_long_semicircles, distance_m, step_length_mm, raw_fields_json
                 ) VALUES(?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)",
            )?;
            for sample in &session.samples {
                statement.execute(params![
                    source_session_id,
                    i64::try_from(sample.ordinal)
                        .map_err(|_| ImportError::new("sample ordinal is out of range"))?,
                    sample.timestamp_utc,
                    sample.heart_rate_bpm,
                    sample.speed_mps,
                    sample.raw_cadence,
                    sample.altitude_m,
                    sample.position_lat_semicircles,
                    sample.position_long_semicircles,
                    sample.distance_m,
                    sample.step_length_mm,
                    sample.raw_fields_json,
                ])?;
            }
        }
        {
            let mut statement = transaction.prepare(
                "INSERT INTO timer_events(
                    source_session_id, ordinal, timestamp_utc, event, event_type, raw_fields_json
                 ) VALUES(?1, ?2, ?3, ?4, ?5, ?6)",
            )?;
            for event in &session.timer_events {
                statement.execute(params![
                    source_session_id,
                    i64::try_from(event.ordinal)
                        .map_err(|_| ImportError::new("event ordinal is out of range"))?,
                    event.timestamp_utc,
                    event.event,
                    event.event_type,
                    event.raw_fields_json,
                ])?;
            }
        }
        Ok(())
    }
}

fn semantic_matches(
    transaction: &rusqlite::Transaction<'_>,
    original_sha256: &str,
    session: &DecodedSession,
) -> Result<Vec<String>, ImportError> {
    let mut statement = transaction.prepare(
        "SELECT a.id, s.timer_seconds, s.distance_m
         FROM activities a
         JOIN source_sessions s ON s.id = a.selected_source_session_id
         WHERE a.library_status = 'active'
           AND s.original_sha256 <> ?1 AND s.start_time_utc = ?2 AND s.sport = ?3
         ORDER BY a.created_at_utc, a.id",
    )?;
    let rows = statement.query_map(
        params![original_sha256, session.start_time_utc, session.sport],
        |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, Option<f64>>(1)?,
                row.get::<_, Option<f64>>(2)?,
            ))
        },
    )?;
    for row in rows {
        let (activity_id, timer_seconds, distance_m) = row?;
        let timer_matches = match (timer_seconds, session.timer_seconds) {
            (Some(left), Some(right)) => (left - right).abs() <= 1.0,
            (None, None) => true,
            _ => false,
        };
        let distance_matches = match (distance_m, session.distance_m) {
            (Some(left), Some(right)) => (left - right).abs() <= 10.0,
            (None, None) => true,
            _ => false,
        };
        if timer_matches && distance_matches {
            return Ok(vec![activity_id]);
        }
    }
    Ok(Vec::new())
}
