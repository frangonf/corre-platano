//! Storage for the metric engine: session readers, athlete profile CRUD,
//! load seed and rebuildable daily series rows.

use chrono::Utc;
use chrono_tz::Tz;
use rusqlite::{OptionalExtension as _, params};

use super::{LibraryStorage, StorageError, bump_dataset_revision, now_utc};
use crate::metrics::chart::{ActivityChartData, build_chart_data};
use crate::metrics::daily::{
    DailyLoadInput, DailyLoadRow, DailySeries, DayKind, LoadSeed, rebuild_daily_series,
    series_method_version,
};
use crate::metrics::load::{AthleteProfileEntry, CadenceUnit, valid_local_date};
use crate::metrics::report::{
    SessionMetricData, session_load_for_method, source_metadata_from_fields,
};
use crate::metrics::{LapRecord, MetricSample, MetricSession, MetricTimerEvent};

impl LibraryStorage {
    /// Full metric inputs for one activity's selected source session.
    pub fn session_metric_data(
        &self,
        activity_id: &str,
        profile_date: Option<&str>,
    ) -> Result<Option<SessionMetricData>, StorageError> {
        let connection = self.connection()?;
        let session_row: Option<(MetricSession, String, String)> = connection
            .query_row(
                "SELECT s.id, a.id, s.local_date, s.sport, s.start_time_utc, s.end_time_utc,
                        s.distance_m, s.timer_seconds, s.elapsed_seconds, a.session_rpe,
                        s.raw_avg_cadence, s.raw_fields_json, s.parser_version
                 FROM activities a
                 JOIN source_sessions s ON s.id = a.selected_source_session_id
                 WHERE a.id = ?1 AND a.library_status = 'active'
               AND NOT EXISTS(SELECT 1 FROM activity_removals r WHERE r.activity_id = a.id)",
                [activity_id],
                |row| {
                    Ok((
                        MetricSession {
                            source_session_id: row.get(0)?,
                            activity_id: row.get(1)?,
                            local_date: row.get(2)?,
                            sport: row.get(3)?,
                            start_time_utc: row.get(4)?,
                            end_time_utc: row.get(5)?,
                            distance_m: row.get(6)?,
                            timer_seconds: row.get(7)?,
                            elapsed_seconds: row.get(8)?,
                            session_rpe: row.get(9)?,
                            raw_avg_cadence: row
                                .get::<_, Option<i64>>(10)?
                                .map(|value| value as f64),
                            raw_avg_step_length_mm: None,
                            lap_distances_m: Vec::new(),
                        },
                        row.get(11)?,
                        row.get(12)?,
                    ))
                },
            )
            .optional()?;
        let Some((mut session, raw_fields_json, parser_version)) = session_row else {
            return Ok(None);
        };

        let mut samples_statement = connection.prepare(
            "SELECT timestamp_utc, heart_rate_bpm, speed_mps, raw_cadence, altitude_m,
                    position_lat_semicircles, position_long_semicircles, distance_m, step_length_mm
             FROM samples WHERE source_session_id = ?1 ORDER BY ordinal",
        )?;
        let samples = samples_statement
            .query_map([&session.source_session_id], |row| {
                Ok(MetricSample {
                    timestamp_utc: row.get(0)?,
                    heart_rate_bpm: row.get(1)?,
                    speed_mps: row.get(2)?,
                    raw_cadence: row.get::<_, Option<i64>>(3)?.map(|value| value as f64),
                    step_length_mm: row.get(8)?,
                    altitude_m: row.get(4)?,
                    position_lat_semicircles: row.get(5)?,
                    position_long_semicircles: row.get(6)?,
                    distance_m: row.get(7)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;

        let mut timers_statement = connection.prepare(
            "SELECT timestamp_utc, event_type FROM timer_events
             WHERE source_session_id = ?1 AND event = 'timer' ORDER BY ordinal",
        )?;
        let timer_events = timers_statement
            .query_map([&session.source_session_id], |row| {
                Ok(MetricTimerEvent {
                    timestamp_utc: row.get(0)?,
                    event_type: row.get(1)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;

        let mut laps_statement = connection.prepare(
            "SELECT ordinal, start_time_utc, end_time_utc, distance_m, timer_seconds, avg_speed_mps
             FROM laps WHERE source_session_id = ?1 ORDER BY ordinal",
        )?;
        let laps = laps_statement
            .query_map([&session.source_session_id], |row| {
                Ok(LapRecord {
                    ordinal: usize::try_from(row.get::<_, i64>(0)?).unwrap_or_default(),
                    start_time_utc: row.get(1)?,
                    end_time_utc: row.get(2)?,
                    distance_m: row.get(3)?,
                    timer_seconds: row.get(4)?,
                    avg_speed_mps: row.get(5)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;
        session.lap_distances_m = laps.iter().map(|lap| lap.distance_m).collect();

        let profile = match profile_date {
            Some(date) => self.profile_at_with(&connection, date)?,
            None => self.profile_at_with(&connection, &session.local_date)?,
        };

        let source_metadata =
            source_metadata_from_fields(&raw_fields_json, &session, &parser_version);
        session.raw_avg_step_length_mm = source_metadata
            .iter()
            .find(|metadata| {
                metadata.key == "avg_step_length" && metadata.unit.as_deref() == Some("mm")
            })
            .and_then(|metadata| metadata.value.as_f64())
            .filter(|value| value.is_finite() && *value > 0.0);
        Ok(Some(SessionMetricData {
            session,
            samples,
            timer_events,
            laps,
            profile,
            source_metadata,
        }))
    }

    /// Return a bounded display projection while keeping all source samples
    /// available to the metric calculators.
    pub fn activity_chart_data(
        &self,
        activity_id: &str,
        max_points: usize,
    ) -> Result<Option<ActivityChartData>, StorageError> {
        let data = self.session_metric_data(activity_id, None)?;
        Ok(data.map(|data| {
            build_chart_data(
                &data.session,
                &data.samples,
                &data.timer_events,
                &data.laps,
                data.profile.as_ref(),
                max_points,
            )
        }))
    }

    /// Minimal per-activity metric inputs across the library, for series
    /// rebuilds: identity, dates and durations only, with samples for load.
    pub fn session_metric_data_all(&self) -> Result<Vec<SessionMetricData>, StorageError> {
        let connection = self.connection()?;
        let mut id_rows = connection.prepare(
            "SELECT a.id FROM activities a
             JOIN source_sessions s ON s.id = a.selected_source_session_id
             WHERE a.library_status = 'active' AND a.duplicate_status = 'clear'
               AND NOT EXISTS(SELECT 1 FROM activity_removals r WHERE r.activity_id = a.id)
             ORDER BY s.start_time_utc, a.id",
        )?;
        let ids = id_rows
            .query_map([], |row| row.get::<_, String>(0))?
            .collect::<Result<Vec<_>, _>>()?;
        let mut all = Vec::new();
        for id in ids {
            if let Some(data) = self.session_metric_data(&id, None)? {
                all.push(data);
            }
        }
        Ok(all)
    }

    // ---- Athlete profile ----

    pub fn upsert_profile_entry(&self, entry: &AthleteProfileEntry) -> Result<i64, StorageError> {
        entry
            .validate()
            .map_err(|message| StorageError::new(format!("invalid athlete profile: {message}")))?;
        let _guard = self.mutation_guard()?;
        let mut connection = self.connection()?;
        let transaction =
            connection.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        let now = now_utc();
        transaction.execute(
            "INSERT INTO athlete_profile_entries(
                effective_date, resting_hr_bpm, max_hr_bpm, zone1_max_bpm, zone2_max_bpm,
                zone3_max_bpm, zone4_max_bpm, cadence_unit, created_at_utc, updated_at_utc)
             VALUES(?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?9)
             ON CONFLICT(effective_date) DO UPDATE SET
                resting_hr_bpm = excluded.resting_hr_bpm,
                max_hr_bpm = excluded.max_hr_bpm,
                zone1_max_bpm = excluded.zone1_max_bpm,
                zone2_max_bpm = excluded.zone2_max_bpm,
                zone3_max_bpm = excluded.zone3_max_bpm,
                zone4_max_bpm = excluded.zone4_max_bpm,
                cadence_unit = excluded.cadence_unit,
                updated_at_utc = excluded.updated_at_utc",
            params![
                entry.effective_date,
                entry.resting_hr_bpm,
                entry.max_hr_bpm,
                entry.zone1_max_bpm,
                entry.zone2_max_bpm,
                entry.zone3_max_bpm,
                entry.zone4_max_bpm,
                match entry.cadence_unit {
                    CadenceUnit::Steps => "steps",
                    CadenceUnit::Strides => "strides",
                },
                now,
            ],
        )?;
        let revision = bump_dataset_revision(&transaction, now)?;
        transaction.commit()?;
        Ok(revision)
    }

    pub fn delete_profile_entry(&self, effective_date: &str) -> Result<i64, StorageError> {
        let _guard = self.mutation_guard()?;
        let mut connection = self.connection()?;
        let transaction =
            connection.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        transaction.execute(
            "DELETE FROM athlete_profile_entries WHERE effective_date = ?1",
            [effective_date],
        )?;
        let revision = bump_dataset_revision(&transaction, now_utc())?;
        transaction.commit()?;
        Ok(revision)
    }

    pub fn profile_history(&self) -> Result<Vec<AthleteProfileEntry>, StorageError> {
        let connection = self.connection()?;
        let mut statement = connection.prepare(
            "SELECT effective_date, resting_hr_bpm, max_hr_bpm, zone1_max_bpm, zone2_max_bpm,
                    zone3_max_bpm, zone4_max_bpm, cadence_unit
             FROM athlete_profile_entries ORDER BY effective_date",
        )?;
        let rows = statement.query_map([], profile_from_row)?;
        Ok(rows.collect::<Result<Vec<_>, _>>()?)
    }

    pub fn profile_at(&self, date: &str) -> Result<Option<AthleteProfileEntry>, StorageError> {
        let connection = self.connection()?;
        self.profile_at_with(&connection, date)
    }

    fn profile_at_with(
        &self,
        connection: &rusqlite::Connection,
        date: &str,
    ) -> Result<Option<AthleteProfileEntry>, StorageError> {
        let row = connection
            .query_row(
                "SELECT effective_date, resting_hr_bpm, max_hr_bpm, zone1_max_bpm, zone2_max_bpm,
                        zone3_max_bpm, zone4_max_bpm, cadence_unit
                 FROM athlete_profile_entries
                 WHERE effective_date <= ?1
                 ORDER BY effective_date DESC LIMIT 1",
                [date],
                profile_from_row,
            )
            .optional()?;
        Ok(row)
    }

    /// Fingerprint of the profile state: any edit changes it and invalidates
    /// persisted series rows.
    pub fn profile_fingerprint(&self) -> Result<String, StorageError> {
        let connection = self.connection()?;
        let fingerprint: Option<(i64, i64, String)> = connection
            .query_row(
                "SELECT count(*), coalesce(max(updated_at_utc), 0),
                        coalesce(max(effective_date), '')
                 FROM athlete_profile_entries",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .optional()?;
        let (count, updated, max_date) = fingerprint.unwrap_or((0, 0, String::new()));
        Ok(format!("profile:{count}:{updated}:{max_date}"))
    }

    // ---- Load seed ----

    pub fn upsert_load_seed(&self, seed: &LoadSeed) -> Result<i64, StorageError> {
        if !valid_local_date(&seed.effective_date) {
            return Err(StorageError::new("seed effective date must be YYYY-MM-DD"));
        }
        if !crate::metrics::daily::DAILY_LOAD_METHODS.contains(&seed.method.as_str()) {
            return Err(StorageError::new("unknown load method"));
        }
        if !seed.ctl.is_finite() || !seed.atl.is_finite() || seed.ctl < 0.0 || seed.atl < 0.0 {
            return Err(StorageError::new("seed CTL and ATL must be non-negative"));
        }
        let _guard = self.mutation_guard()?;
        let mut connection = self.connection()?;
        let transaction =
            connection.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        transaction.execute(
            "INSERT INTO method_load_seeds(method, effective_date, ctl, atl, created_at_utc)
             VALUES(?1, ?2, ?3, ?4, ?5)
             ON CONFLICT(method) DO UPDATE SET effective_date=excluded.effective_date,
             ctl=excluded.ctl, atl=excluded.atl, created_at_utc=excluded.created_at_utc",
            params![
                seed.method,
                seed.effective_date,
                seed.ctl,
                seed.atl,
                now_utc()
            ],
        )?;
        let revision = bump_dataset_revision(&transaction, now_utc())?;
        transaction.commit()?;
        Ok(revision)
    }

    pub fn clear_load_seed(&self, method: &str) -> Result<i64, StorageError> {
        let _guard = self.mutation_guard()?;
        let mut connection = self.connection()?;
        let transaction =
            connection.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        if method == "unassigned" {
            transaction.execute("DELETE FROM load_seeds", [])?;
        } else {
            transaction.execute("DELETE FROM method_load_seeds WHERE method=?1", [method])?;
        }
        let revision = bump_dataset_revision(&transaction, now_utc())?;
        transaction.commit()?;
        Ok(revision)
    }

    pub fn load_seed(&self, method: &str) -> Result<Option<LoadSeed>, StorageError> {
        let connection = self.connection()?;
        let row = connection
            .query_row(
                "SELECT effective_date, ctl, atl FROM method_load_seeds WHERE method=?1
                 UNION ALL SELECT effective_date, ctl, atl FROM load_seeds WHERE ?1='unassigned'
                 ORDER BY effective_date DESC LIMIT 1",
                [method],
                |row| {
                    Ok(LoadSeed {
                        method: method.to_owned(),
                        effective_date: row.get(0)?,
                        ctl: row.get(1)?,
                        atl: row.get(2)?,
                    })
                },
            )
            .optional()?;
        Ok(row)
    }

    // ---- Daily series ----

    /// Persisted series state used for staleness checks.
    fn stored_series_state(
        &self,
        method: &str,
    ) -> Result<Option<(i64, String, String)>, StorageError> {
        let connection = self.connection()?;
        let row = connection
            .query_row(
                "SELECT dataset_revision, method_version, profile_version
                 FROM daily_load_rows WHERE method = ?1 LIMIT 1",
                [method],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .optional()?;
        Ok(row)
    }

    fn save_daily_series(
        &self,
        method: &str,
        series: &DailySeries,
        dataset_revision: i64,
        profile_version: &str,
    ) -> Result<(), StorageError> {
        let mut connection = self.connection()?;
        let transaction = connection.transaction()?;
        transaction.execute("DELETE FROM daily_load_rows WHERE method = ?1", [method])?;
        let now = now_utc();
        for row in &series.rows {
            transaction.execute(
                "INSERT INTO daily_load_rows(
                    method, local_date, load, ctl, atl, tsb, day_kind,
                    dataset_revision, method_version, profile_version, computed_at_utc)
                 VALUES(?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
                params![
                    method,
                    row.local_date,
                    row.load,
                    row.ctl,
                    row.atl,
                    row.tsb,
                    match row.day_kind {
                        DayKind::NoEntry => "no_entry",
                        DayKind::KnownPartial => "known_partial",
                        DayKind::Full => "full",
                    },
                    dataset_revision,
                    series.method_version,
                    profile_version,
                    now,
                ],
            )?;
        }
        transaction.commit()?;
        Ok(())
    }

    fn read_daily_series(&self, method: &str) -> Result<Vec<DailyLoadRow>, StorageError> {
        let connection = self.connection()?;
        let mut statement = connection.prepare(
            "SELECT local_date, load, ctl, atl, tsb, day_kind
             FROM daily_load_rows WHERE method = ?1 ORDER BY local_date",
        )?;
        let rows = statement
            .query_map([method], |row| {
                Ok(DailyLoadRow {
                    local_date: row.get(0)?,
                    load: row.get(1)?,
                    ctl: row.get(2)?,
                    atl: row.get(3)?,
                    tsb: row.get(4)?,
                    day_kind: match row.get::<_, String>(5)?.as_str() {
                        "known_partial" => DayKind::KnownPartial,
                        "full" => DayKind::Full,
                        _ => DayKind::NoEntry,
                    },
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(rows)
    }

    /// Ensure the persisted series is current, rebuilding deterministically
    /// when the dataset revision, profile fingerprint, seed or method version
    /// changed. Returns the up-to-date series.
    pub fn daily_series(
        &self,
        method: &str,
        seed: Option<&LoadSeed>,
        rebuild: bool,
    ) -> Result<DailySeries, StorageError> {
        let dataset_revision = self.dataset_revision()?;
        let profile_version = self.profile_fingerprint()?;
        let seed = seed.filter(|s| s.method == method);
        let seed_fingerprint = crate::metrics::report::seed_fingerprint(seed);
        let as_of = self.today_local_date()?;
        let staleness_key = format!("{profile_version}|{seed_fingerprint}|{as_of}");
        if !rebuild
            && let Some((stored_revision, stored_method_version, stored_profile)) =
                self.stored_series_state(method)?
            && stored_revision == dataset_revision
            && stored_method_version == series_method_version(method)
            && stored_profile == staleness_key
        {
            let rows = self.read_daily_series(method)?;
            return Ok(DailySeries {
                method: method.to_owned(),
                method_version: series_method_version(method),
                rows,
                seeded_from_zero: seed.is_none(),
            });
        }

        let sessions = self.session_metric_data_all()?;
        let mut inputs = Vec::new();
        for data in &sessions {
            let load = session_load_for_method(data, method).map_err(StorageError::new)?;
            inputs.push(load);
        }
        {
            // A manual session is known training even when it has no HR samples.
            let use_rpe = method == crate::metrics::daily::METHOD_SESSION_RPE;
            let connection = self.connection()?;
            let mut statement = connection.prepare(
                "SELECT local_date, duration_seconds, session_rpe
                 FROM manual_activities
                 WHERE removed = 0 AND replaced = 0
                 ORDER BY local_date, id",
            )?;
            let manual_inputs = statement
                .query_map([], |row| {
                    let duration_seconds = row.get::<_, f64>(1)?;
                    let rpe = row.get::<_, Option<i64>>(2)?;
                    Ok(DailyLoadInput {
                        local_date: row.get(0)?,
                        load: rpe
                            .filter(|_| use_rpe)
                            .map(|value| duration_seconds / 60.0 * value as f64),
                        partial: false,
                    })
                })?
                .collect::<Result<Vec<_>, _>>()?;
            inputs.extend(manual_inputs);
        }
        let series = rebuild_daily_series(method, &inputs, seed, &as_of);
        self.save_daily_series(method, &series, dataset_revision, &staleness_key)?;
        Ok(series)
    }

    /// Today's local date in the library timezone.
    pub fn today_local_date(&self) -> Result<String, StorageError> {
        let timezone: String = self.library_timezone()?;
        let tz: Tz = timezone
            .parse()
            .map_err(|_| StorageError::new("library timezone is not an IANA identifier"))?;
        Ok(Utc::now().with_timezone(&tz).format("%Y-%m-%d").to_string())
    }
}

fn profile_from_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<AthleteProfileEntry> {
    let cadence: String = row.get(7)?;
    Ok(AthleteProfileEntry {
        effective_date: row.get(0)?,
        resting_hr_bpm: row.get(1)?,
        max_hr_bpm: row.get(2)?,
        zone1_max_bpm: row.get(3)?,
        zone2_max_bpm: row.get(4)?,
        zone3_max_bpm: row.get(5)?,
        zone4_max_bpm: row.get(6)?,
        cadence_unit: match cadence.as_str() {
            "steps" => CadenceUnit::Steps,
            _ => CadenceUnit::Strides,
        },
    })
}
