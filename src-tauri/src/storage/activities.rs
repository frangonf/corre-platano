use chrono::NaiveDate;
use rusqlite::{OptionalExtension as _, params};

use super::{LibraryStorage, StorageError, bump_dataset_revision, now_utc};

#[derive(Clone, Debug, PartialEq, serde::Deserialize, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ActivityListItem {
    pub id: String,
    pub row_revision: i64,
    pub start_time_utc: i64,
    pub local_date: String,
    pub sport: String,
    pub sub_sport: Option<String>,
    pub distance_m: Option<f64>,
    pub timer_seconds: Option<f64>,
    pub elapsed_seconds: Option<f64>,
    pub moving_seconds: Option<f64>,
    pub lap_count: usize,
    pub duplicate_status: String,
    pub note: Option<String>,
    pub session_rpe: Option<i64>,
}

#[derive(Clone, Debug, PartialEq, serde::Deserialize, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecentActivitySportSummary {
    pub sport: String,
    pub activity_count: usize,
    pub distance_m: Option<f64>,
    pub duration_seconds: Option<f64>,
    pub missing_distance_count: usize,
    pub missing_duration_count: usize,
}

#[derive(Clone, Debug, PartialEq, serde::Deserialize, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecentActivitySummary {
    pub start_date: String,
    pub end_date: String,
    pub activity_count: usize,
    pub sports: Vec<RecentActivitySportSummary>,
}

#[derive(Clone, Debug, PartialEq, serde::Deserialize, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ActivitySource {
    pub source_session_id: String,
    pub sha256: String,
    pub bytes: usize,
    pub source_name: Option<String>,
    pub manufacturer: Option<String>,
    pub product_name: Option<String>,
    pub parser_version: String,
    pub local_date_source: serde_json::Value,
}

#[derive(Clone, Debug, PartialEq, serde::Deserialize, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ActivityLap {
    pub ordinal: usize,
    pub start_time_utc: Option<i64>,
    pub end_time_utc: Option<i64>,
    pub distance_m: Option<f64>,
    pub timer_seconds: Option<f64>,
    pub elapsed_seconds: Option<f64>,
    pub avg_speed_mps: Option<f64>,
    pub avg_heart_rate_bpm: Option<i64>,
    pub trigger: Option<String>,
}

#[derive(Clone, Debug, PartialEq, serde::Deserialize, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ActivityDetail {
    pub activity: ActivityListItem,
    pub source: ActivitySource,
    pub available_sources: Vec<ActivitySource>,
    pub laps: Vec<ActivityLap>,
    pub sample_count: usize,
    pub non_null_heart_rate_count: usize,
    pub non_null_speed_count: usize,
    pub non_null_cadence_count: usize,
    pub non_null_altitude_count: usize,
    pub non_null_step_length_count: usize,
    pub valid_position_count: usize,
}

#[derive(Clone, Debug, PartialEq, Eq, serde::Deserialize, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AnnotationUpdate {
    pub row_revision: i64,
    pub dataset_revision: i64,
}

#[derive(Clone, Debug, PartialEq, Eq, serde::Deserialize, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SemanticDuplicateCandidate {
    pub id: i64,
    pub existing_activity_id: String,
    pub candidate_activity_id: String,
    pub status: String,
    pub evidence: serde_json::Value,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Deserialize, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub enum DuplicateResolution {
    KeepSeparate,
    SameWorkout,
}

/// One session per accepted import or active manual entry. Keep pending candidates
/// in the library for review, outside the journal used for training decisions.
pub(crate) const TRAINING_SESSIONS: &str = "
    SELECT a.id AS activity_id, CASE
             WHEN s.parser_version LIKE 'gpx-%' THEN 'gpx'
             WHEN s.parser_version LIKE 'tcx-%' THEN 'tcx'
             WHEN s.parser_version LIKE 'phone-recording/%' THEN 'phone'
             ELSE 'fit' END AS origin,
           s.local_date, NULL AS local_time, s.sport, s.distance_m,
           coalesce(s.timer_seconds,s.elapsed_seconds) AS duration_seconds, a.session_rpe, a.note,
           s.start_time_utc, s.end_time_utc, s.local_date_source_json
    FROM activities a JOIN source_sessions s ON s.id = a.selected_source_session_id
    WHERE a.library_status = 'active' AND a.duplicate_status = 'clear'
      AND NOT EXISTS(SELECT 1 FROM activity_removals r WHERE r.activity_id = a.id)
    UNION ALL
    SELECT id, 'manual', local_date, local_time, sport, distance_m, duration_seconds, session_rpe, note, NULL, NULL, NULL
    FROM manual_activities WHERE removed = 0 AND replaced = 0";

impl LibraryStorage {
    pub fn recent_activity_summary(
        &self,
        start_date: &str,
        end_date: &str,
    ) -> Result<RecentActivitySummary, StorageError> {
        let start = NaiveDate::parse_from_str(start_date, "%Y-%m-%d")
            .map_err(|_| StorageError::new("summary start date must be YYYY-MM-DD"))?;
        let end = NaiveDate::parse_from_str(end_date, "%Y-%m-%d")
            .map_err(|_| StorageError::new("summary end date must be YYYY-MM-DD"))?;
        if end < start {
            return Err(StorageError::new(
                "summary end date must not precede its start date",
            ));
        }

        let connection = self.connection()?;
        let mut statement = connection.prepare(&format!(
            "WITH recent AS ({TRAINING_SESSIONS})
             SELECT sport, COUNT(*), SUM(distance_m), SUM(duration_seconds),
                    SUM(CASE WHEN distance_m IS NULL THEN 1 ELSE 0 END),
                    SUM(CASE WHEN duration_seconds IS NULL THEN 1 ELSE 0 END)
             FROM recent WHERE local_date BETWEEN ?1 AND ?2
             GROUP BY sport
             ORDER BY sport"
        ))?;
        let sports = statement
            .query_map(params![start_date, end_date], |row| {
                Ok(RecentActivitySportSummary {
                    sport: row.get(0)?,
                    activity_count: row.get::<_, i64>(1)? as usize,
                    distance_m: row.get(2)?,
                    duration_seconds: row.get(3)?,
                    missing_distance_count: row.get::<_, i64>(4)? as usize,
                    missing_duration_count: row.get::<_, i64>(5)? as usize,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;
        let activity_count = sports.iter().map(|sport| sport.activity_count).sum();

        Ok(RecentActivitySummary {
            start_date: start_date.to_owned(),
            end_date: end_date.to_owned(),
            activity_count,
            sports,
        })
    }

    pub fn list_activities(&self) -> Result<Vec<ActivityListItem>, StorageError> {
        let connection = self.connection()?;
        let mut statement = connection.prepare(
            "SELECT a.id, a.row_revision, s.start_time_utc, s.local_date, s.sport, s.sub_sport,
                    s.distance_m, s.timer_seconds, s.elapsed_seconds, s.moving_seconds,
                    (SELECT count(*) FROM laps l WHERE l.source_session_id = s.id),
                    a.duplicate_status, a.note, a.session_rpe
             FROM activities a
             JOIN source_sessions s ON s.id = a.selected_source_session_id
             WHERE a.library_status = 'active'
               AND NOT EXISTS(SELECT 1 FROM activity_removals r WHERE r.activity_id = a.id)
             ORDER BY s.start_time_utc DESC, a.id",
        )?;
        let rows = statement.query_map([], activity_from_row)?;
        rows.collect::<Result<Vec<_>, _>>()
            .map_err(StorageError::from)
    }

    pub fn list_removed_activities(&self) -> Result<Vec<ActivityListItem>, StorageError> {
        let connection = self.connection()?;
        let mut statement = connection.prepare(
            "SELECT a.id, a.row_revision, s.start_time_utc, s.local_date, s.sport, s.sub_sport,
                    s.distance_m, s.timer_seconds, s.elapsed_seconds, s.moving_seconds,
                    (SELECT count(*) FROM laps l WHERE l.source_session_id = s.id),
                    a.duplicate_status, a.note, a.session_rpe
             FROM activity_removals r
             JOIN activities a ON a.id = r.activity_id
             JOIN source_sessions s ON s.id = a.selected_source_session_id
             ORDER BY r.removed_at_utc DESC, a.id",
        )?;
        let rows = statement.query_map([], activity_from_row)?;
        rows.collect::<Result<Vec<_>, _>>()
            .map_err(StorageError::from)
    }

    pub fn list_semantic_duplicate_candidates(
        &self,
    ) -> Result<Vec<SemanticDuplicateCandidate>, StorageError> {
        let connection = self.connection()?;
        let mut statement = connection.prepare(
            "SELECT id, existing_activity_id, candidate_activity_id, status, evidence_json
             FROM semantic_duplicate_candidates
             ORDER BY created_at_utc, id",
        )?;
        let rows = statement.query_map([], |row| {
            let evidence_json: String = row.get(4)?;
            Ok(SemanticDuplicateCandidate {
                id: row.get(0)?,
                existing_activity_id: row.get(1)?,
                candidate_activity_id: row.get(2)?,
                status: row.get(3)?,
                evidence: serde_json::from_str(&evidence_json).unwrap_or(serde_json::Value::Null),
            })
        })?;
        rows.collect::<Result<Vec<_>, _>>()
            .map_err(StorageError::from)
    }

    pub fn resolve_semantic_duplicate(
        &self,
        candidate_id: i64,
        resolution: DuplicateResolution,
    ) -> Result<i64, StorageError> {
        let _guard = self.mutation_guard()?;
        let mut connection = self.connection()?;
        let transaction =
            connection.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        let candidate_activity_id: String = transaction
            .query_row(
                "SELECT candidate_activity_id
                 FROM semantic_duplicate_candidates
                 WHERE id = ?1 AND status = 'pending'",
                [candidate_id],
                |row| row.get(0),
            )
            .optional()?
            .ok_or_else(|| StorageError::new("duplicate candidate is not pending"))?;
        match resolution {
            DuplicateResolution::KeepSeparate => {
                transaction.execute(
                    "UPDATE semantic_duplicate_candidates
                     SET status = 'kept_separate', resolved_at_utc = ?1
                     WHERE id = ?2",
                    params![now_utc(), candidate_id],
                )?;
            }
            DuplicateResolution::SameWorkout => {
                let (existing_activity_id, source_session_id, note, session_rpe): (
                    String,
                    String,
                    Option<String>,
                    Option<i64>,
                ) = transaction.query_row(
                    "SELECT d.existing_activity_id, a.selected_source_session_id, a.note, a.session_rpe
                     FROM semantic_duplicate_candidates d
                     JOIN activities a ON a.id = d.candidate_activity_id
                     WHERE d.id = ?1",
                    [candidate_id],
                    |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
                )?;
                if note.is_some() || session_rpe.is_some() {
                    return Err(StorageError::new(
                        "move candidate annotations before linking it as the same workout",
                    ));
                }
                transaction.execute(
                    "DELETE FROM source_choices WHERE activity_id = ?1",
                    [&candidate_activity_id],
                )?;
                transaction.execute(
                    "DELETE FROM activity_sources WHERE activity_id = ?1 AND source_session_id = ?2",
                    params![candidate_activity_id, source_session_id],
                )?;
                transaction.execute(
                    "INSERT INTO activity_sources(activity_id, source_session_id, linked_at_utc)
                     VALUES(?1, ?2, ?3)",
                    params![existing_activity_id, source_session_id, now_utc()],
                )?;
                transaction.execute(
                    "UPDATE activities
                     SET library_status = 'linked', duplicate_status = 'clear',
                         row_revision = row_revision + 1, updated_at_utc = ?1
                     WHERE id = ?2",
                    params![now_utc(), candidate_activity_id],
                )?;
                transaction.execute(
                    "UPDATE semantic_duplicate_candidates
                     SET status = 'same_workout', resolved_at_utc = ?1
                     WHERE id = ?2",
                    params![now_utc(), candidate_id],
                )?;
            }
        }
        let pending: bool = transaction.query_row(
            "SELECT EXISTS(
                SELECT 1 FROM semantic_duplicate_candidates
                WHERE candidate_activity_id = ?1 AND status = 'pending'
             )",
            [&candidate_activity_id],
            |row| row.get(0),
        )?;
        if !pending {
            transaction.execute(
                "UPDATE activities
                 SET duplicate_status = 'clear', row_revision = row_revision + 1, updated_at_utc = ?1
                 WHERE id = ?2 AND duplicate_status <> 'clear'",
                params![now_utc(), candidate_activity_id],
            )?;
        }
        let revision = bump_dataset_revision(&transaction, now_utc())?;
        transaction.commit()?;
        Ok(revision)
    }

    pub fn select_activity_source(
        &self,
        activity_id: &str,
        expected_row_revision: i64,
        source_session_id: &str,
    ) -> Result<i64, StorageError> {
        let _guard = self.mutation_guard()?;
        let mut connection = self.connection()?;
        let transaction =
            connection.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        let linked: bool = transaction.query_row(
            "SELECT EXISTS(
                SELECT 1 FROM activity_sources
                WHERE activity_id = ?1 AND source_session_id = ?2
             )",
            params![activity_id, source_session_id],
            |row| row.get(0),
        )?;
        if !linked {
            return Err(StorageError::new(
                "source session is not linked to this activity",
            ));
        }
        let now = now_utc();
        let changed = transaction.execute(
            "UPDATE activities
             SET selected_source_session_id = ?1, row_revision = row_revision + 1, updated_at_utc = ?2
             WHERE id = ?3 AND library_status = 'active' AND row_revision = ?4",
            params![source_session_id, now, activity_id, expected_row_revision],
        )?;
        if changed == 0 {
            return Err(StorageError::new("activity changed since it was loaded"));
        }
        let revision = bump_dataset_revision(&transaction, now)?;
        transaction.execute(
            "UPDATE source_choices
             SET source_session_id = ?1, chosen_at_utc = ?2, dataset_revision = ?3
             WHERE activity_id = ?4",
            params![source_session_id, now, revision, activity_id],
        )?;
        transaction.commit()?;
        Ok(revision)
    }

    pub fn update_activity_annotations(
        &self,
        activity_id: &str,
        expected_row_revision: i64,
        note: Option<&str>,
        session_rpe: Option<i64>,
    ) -> Result<AnnotationUpdate, StorageError> {
        if session_rpe.is_some_and(|value| !(0..=10).contains(&value)) {
            return Err(StorageError::new(
                "session RPE must be a whole number from 0 to 10",
            ));
        }
        let note = note.map(str::trim).filter(|value| !value.is_empty());
        if note.is_some_and(|value| value.chars().count() > 10_000) {
            return Err(StorageError::new("activity note exceeds 10,000 characters"));
        }

        let _guard = self.mutation_guard()?;
        let mut connection = self.connection()?;
        let transaction =
            connection.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        let now = now_utc();
        let changed = transaction.execute(
            "UPDATE activities
             SET note = ?1, session_rpe = ?2, row_revision = row_revision + 1, updated_at_utc = ?3
             WHERE id = ?4 AND row_revision = ?5",
            params![note, session_rpe, now, activity_id, expected_row_revision],
        )?;
        if changed == 0 {
            let exists: bool = transaction.query_row(
                "SELECT EXISTS(SELECT 1 FROM activities WHERE id = ?1)",
                [activity_id],
                |row| row.get(0),
            )?;
            return Err(StorageError::new(if exists {
                "activity changed since it was loaded"
            } else {
                "activity does not exist"
            }));
        }
        let dataset_revision = bump_dataset_revision(&transaction, now)?;
        transaction.commit()?;
        Ok(AnnotationUpdate {
            row_revision: expected_row_revision + 1,
            dataset_revision,
        })
    }

    pub fn activity_detail(
        &self,
        activity_id: &str,
    ) -> Result<Option<ActivityDetail>, StorageError> {
        let connection = self.connection()?;
        let row = connection
            .query_row(
                "SELECT a.id, a.row_revision, s.start_time_utc, s.local_date, s.sport, s.sub_sport,
                        s.distance_m, s.timer_seconds, s.elapsed_seconds, s.moving_seconds,
                        (SELECT count(*) FROM laps l WHERE l.source_session_id = s.id),
                        a.duplicate_status, a.note, a.session_rpe,
                        s.id, o.sha256, o.byte_length, o.source_name, o.manufacturer, o.product_name,
                        s.parser_version, s.local_date_source_json,
                        (SELECT count(*) FROM samples p WHERE p.source_session_id = s.id),
                        (SELECT count(*) FROM samples p WHERE p.source_session_id = s.id AND p.heart_rate_bpm IS NOT NULL),
                        (SELECT count(*) FROM samples p WHERE p.source_session_id = s.id AND p.speed_mps IS NOT NULL),
                        (SELECT count(*) FROM samples p WHERE p.source_session_id = s.id AND p.raw_cadence IS NOT NULL),
                        (SELECT count(*) FROM samples p WHERE p.source_session_id = s.id AND p.altitude_m IS NOT NULL),
                        (SELECT count(*) FROM samples p WHERE p.source_session_id = s.id AND p.step_length_mm IS NOT NULL),
                        (SELECT count(*) FROM samples p WHERE p.source_session_id = s.id AND p.position_lat_semicircles IS NOT NULL AND p.position_long_semicircles IS NOT NULL)
                 FROM activities a
                 JOIN source_sessions s ON s.id = a.selected_source_session_id
                 JOIN original_files o ON o.sha256 = s.original_sha256
                 WHERE a.id = ?1 AND a.library_status = 'active'
               AND NOT EXISTS(SELECT 1 FROM activity_removals r WHERE r.activity_id = a.id)",
                [activity_id],
                |row| {
                    let activity = activity_from_row(row)?;
                    let local_date_source_json: String = row.get(21)?;
                    Ok((
                        activity,
                        ActivitySource {
                            source_session_id: row.get(14)?,
                            sha256: row.get(15)?,
                            bytes: usize::try_from(row.get::<_, i64>(16)?).unwrap_or_default(),
                            source_name: row.get(17)?,
                            manufacturer: row.get(18)?,
                            product_name: row.get(19)?,
                            parser_version: row.get(20)?,
                            local_date_source: serde_json::from_str(&local_date_source_json)
                                .unwrap_or(serde_json::Value::Null),
                        },
                        usize::try_from(row.get::<_, i64>(22)?).unwrap_or_default(),
                        usize::try_from(row.get::<_, i64>(23)?).unwrap_or_default(),
                        usize::try_from(row.get::<_, i64>(24)?).unwrap_or_default(),
                        usize::try_from(row.get::<_, i64>(25)?).unwrap_or_default(),
                        usize::try_from(row.get::<_, i64>(26)?).unwrap_or_default(),
                        usize::try_from(row.get::<_, i64>(27)?).unwrap_or_default(),
                        usize::try_from(row.get::<_, i64>(28)?).unwrap_or_default(),
                    ))
                },
            )
            .optional()?;
        let Some((
            activity,
            source,
            sample_count,
            heart_rate,
            speed,
            cadence,
            altitude,
            step_length,
            positions,
        )) = row
        else {
            return Ok(None);
        };

        let mut sources_statement = connection.prepare(
            "SELECT s.id, o.sha256, o.byte_length, o.source_name, o.manufacturer, o.product_name,
                    s.parser_version, s.local_date_source_json
             FROM activity_sources link
             JOIN source_sessions s ON s.id = link.source_session_id
             JOIN original_files o ON o.sha256 = s.original_sha256
             WHERE link.activity_id = ?1
             ORDER BY link.linked_at_utc, s.id",
        )?;
        let available_sources = sources_statement
            .query_map([activity_id], |row| {
                let local_date_source_json: String = row.get(7)?;
                Ok(ActivitySource {
                    source_session_id: row.get(0)?,
                    sha256: row.get(1)?,
                    bytes: usize::try_from(row.get::<_, i64>(2)?).unwrap_or_default(),
                    source_name: row.get(3)?,
                    manufacturer: row.get(4)?,
                    product_name: row.get(5)?,
                    parser_version: row.get(6)?,
                    local_date_source: serde_json::from_str(&local_date_source_json)
                        .unwrap_or(serde_json::Value::Null),
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;

        let mut statement = connection.prepare(
            "SELECT ordinal, start_time_utc, end_time_utc, distance_m, timer_seconds,
                    elapsed_seconds, avg_speed_mps, avg_heart_rate_bpm, trigger
             FROM laps WHERE source_session_id = ?1 ORDER BY ordinal",
        )?;
        let laps = statement
            .query_map(params![source.source_session_id], |row| {
                Ok(ActivityLap {
                    ordinal: usize::try_from(row.get::<_, i64>(0)?).unwrap_or_default(),
                    start_time_utc: row.get(1)?,
                    end_time_utc: row.get(2)?,
                    distance_m: row.get(3)?,
                    timer_seconds: row.get(4)?,
                    elapsed_seconds: row.get(5)?,
                    avg_speed_mps: row.get(6)?,
                    avg_heart_rate_bpm: row.get(7)?,
                    trigger: row.get(8)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;

        Ok(Some(ActivityDetail {
            activity,
            source,
            available_sources,
            laps,
            sample_count,
            non_null_heart_rate_count: heart_rate,
            non_null_speed_count: speed,
            non_null_cadence_count: cadence,
            non_null_altitude_count: altitude,
            non_null_step_length_count: step_length,
            valid_position_count: positions,
        }))
    }
}

fn activity_from_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<ActivityListItem> {
    Ok(ActivityListItem {
        id: row.get(0)?,
        row_revision: row.get(1)?,
        start_time_utc: row.get(2)?,
        local_date: row.get(3)?,
        sport: row.get(4)?,
        sub_sport: row.get(5)?,
        distance_m: row.get(6)?,
        timer_seconds: row.get(7)?,
        elapsed_seconds: row.get(8)?,
        moving_seconds: row.get(9)?,
        lap_count: usize::try_from(row.get::<_, i64>(10)?).unwrap_or_default(),
        duplicate_status: row.get(11)?,
        note: row.get(12)?,
        session_rpe: row.get(13)?,
    })
}
