use chrono::{Datelike as _, Duration, NaiveDate};
use rusqlite::{OptionalExtension as _, params};
use serde::{Deserialize, Serialize};

use crate::{
    metrics::{
        MetricOrigin,
        distance::{LapBounds, reconstruct_distance},
        report::{SessionMetricData, activity_metrics},
        timeline::build_timeline,
    },
    storage::{
        ActivityListItem, LibraryStorage, StorageError, bump_dataset_revision as bump_revision,
        now_utc,
    },
};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum GoalCadence {
    Weekly,
    Monthly,
    Annual,
}

impl GoalCadence {
    fn as_str(self) -> &'static str {
        match self {
            Self::Weekly => "weekly",
            Self::Monthly => "monthly",
            Self::Annual => "annual",
        }
    }

    fn parse(value: &str) -> Result<Self, StorageError> {
        match value {
            "weekly" => Ok(Self::Weekly),
            "monthly" => Ok(Self::Monthly),
            "annual" => Ok(Self::Annual),
            _ => Err(StorageError::new("unknown goal cadence")),
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum GoalMeasure {
    Distance,
    Duration,
}

impl GoalMeasure {
    fn as_str(self) -> &'static str {
        match self {
            Self::Distance => "distance",
            Self::Duration => "duration",
        }
    }

    fn parse(value: &str) -> Result<Self, StorageError> {
        match value {
            "distance" => Ok(Self::Distance),
            "duration" => Ok(Self::Duration),
            _ => Err(StorageError::new("unknown goal measure")),
        }
    }
}

#[derive(Clone, Debug, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NewGoal {
    pub sport: String,
    pub cadence: GoalCadence,
    pub measure: GoalMeasure,
    /// Metres for distance goals and seconds for duration goals.
    pub target: f64,
    pub effective_date: String,
}

#[derive(Clone, Debug, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GoalRevision {
    pub id: String,
    pub expected_row_revision: i64,
    pub effective_date: String,
    /// Metres for distance goals and seconds for duration goals.
    pub target: f64,
}

#[derive(Clone, Debug, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GoalDefinition {
    pub id: String,
    pub effective_date: String,
    pub sport: String,
    pub cadence: GoalCadence,
    pub measure: GoalMeasure,
    pub target: f64,
    pub row_revision: i64,
}

#[derive(Clone, Debug, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GoalPeriodProgress {
    pub period_start: String,
    pub period_end: String,
    pub value: f64,
    pub target: f64,
    pub measured_activity_count: usize,
    pub missing_activity_count: usize,
}

#[derive(Clone, Debug, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GoalProgress {
    pub goal: GoalDefinition,
    pub sport: String,
    pub method_version: String,
    pub definition: String,
    pub period_start: String,
    pub period_end: String,
    pub value: f64,
    pub target: f64,
    pub measured_activity_count: usize,
    pub missing_activity_count: usize,
    pub history: Vec<GoalPeriodProgress>,
}

#[derive(Clone, Debug, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NewShoe {
    pub name: String,
    pub brand: Option<String>,
    pub model: Option<String>,
    pub notes: Option<String>,
    pub reminder_distance_m: Option<f64>,
}

#[derive(Clone, Debug, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Shoe {
    pub id: String,
    pub name: String,
    pub brand: Option<String>,
    pub model: Option<String>,
    pub notes: Option<String>,
    pub reminder_distance_m: Option<f64>,
    pub archived: bool,
    pub row_revision: i64,
}

#[derive(Clone, Debug, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ShoeUsage {
    pub shoe: Shoe,
    pub distance_m: f64,
    pub method_version: String,
    pub definition: String,
    pub activity_count: usize,
    pub is_default: bool,
    pub reminder_reached: bool,
}

#[derive(Clone, Debug, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NewSavedComparison {
    pub name: String,
    pub activity_ids: Vec<String>,
}

#[derive(Clone, Debug, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedComparison {
    #[serde(default)]
    pub phone_gps_ids: Vec<String>,
    pub id: String,
    pub name: String,
    pub activities: Vec<ActivityListItem>,
    pub deltas: Vec<ActivityComparisonDelta>,
}

#[derive(Clone, Debug, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ActivityComparisonDelta {
    pub activity_id: String,
    pub distance_m: Option<f64>,
    pub timer_seconds: Option<f64>,
    pub pace_seconds_per_km: Option<f64>,
    pub distance_delta_m: Option<f64>,
    pub timer_delta_seconds: Option<f64>,
    pub pace_delta_seconds_per_km: Option<f64>,
}

#[derive(Clone, Debug, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NewRouteGroup {
    pub name: String,
    pub activity_ids: Vec<String>,
}

#[derive(Clone, Debug, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RouteGroup {
    pub id: String,
    pub name: String,
    pub activities: Vec<ActivityListItem>,
}

#[derive(Clone, Debug, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Achievement {
    pub key: String,
    pub kind: String,
    pub label: String,
    /// Standard in metres for lap and rolling records, seconds for duration efforts.
    pub target: f64,
    pub activity_id: String,
    pub local_date: String,
    pub sport: String,
    pub value: f64,
    pub unit: String,
    pub origin: String,
    pub method_version: String,
    pub definition: String,
}

#[derive(Clone, Debug, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TrackingDashboard {
    #[serde(default)]
    pub has_phone_distance: bool,
    pub goal_progress: Vec<GoalProgress>,
    pub shoes: Vec<ShoeUsage>,
    pub removed_activities: Vec<ActivityListItem>,
    pub saved_comparisons: Vec<SavedComparison>,
    pub route_groups: Vec<RouteGroup>,
    pub achievements: Vec<Achievement>,
    pub activity_shoe_ids: std::collections::BTreeMap<String, String>,
}

impl LibraryStorage {
    pub fn create_saved_comparison(
        &self,
        input: &NewSavedComparison,
    ) -> Result<SavedComparison, StorageError> {
        if !(2..=4).contains(&input.activity_ids.len()) {
            return Err(StorageError::new(
                "a saved comparison requires two to four activities",
            ));
        }
        let (id, name) = self.create_activity_collection(
            "saved_comparisons",
            "saved_comparison_activities",
            "comparison_id",
            &input.name,
            &input.activity_ids,
        )?;
        let (activities, phone_gps_ids) =
            self.collection_activities("saved_comparison_activities", "comparison_id", &id)?;
        Ok(SavedComparison {
            phone_gps_ids,
            deltas: comparison_deltas(&activities),
            activities,
            id,
            name,
        })
    }

    pub fn create_route_group(&self, input: &NewRouteGroup) -> Result<RouteGroup, StorageError> {
        if input.activity_ids.is_empty() {
            return Err(StorageError::new("a route group requires an activity"));
        }
        let (id, name) = self.create_activity_collection(
            "route_groups",
            "route_group_activities",
            "route_group_id",
            &input.name,
            &input.activity_ids,
        )?;
        Ok(RouteGroup {
            activities: self
                .collection_activities("route_group_activities", "route_group_id", &id)?
                .0,
            id,
            name,
        })
    }

    fn create_activity_collection(
        &self,
        collection_table: &str,
        member_table: &str,
        foreign_key: &str,
        name: &str,
        activity_ids: &[String],
    ) -> Result<(String, String), StorageError> {
        let name = name.trim();
        let unique = activity_ids
            .iter()
            .collect::<std::collections::HashSet<_>>();
        if name.is_empty() || unique.len() != activity_ids.len() {
            return Err(StorageError::new(
                "collection name and distinct activities are required",
            ));
        }
        let _guard = self.mutation_guard()?;
        let mut connection = self.connection()?;
        let transaction = connection.transaction()?;
        for activity_id in activity_ids {
            let active: bool = transaction.query_row(
                "SELECT EXISTS(
                    SELECT 1 FROM activities a
                    WHERE a.id = ?1 AND a.library_status = 'active'
                      AND NOT EXISTS(SELECT 1 FROM activity_removals r WHERE r.activity_id = a.id)
                 )",
                [activity_id],
                |row| row.get(0),
            )?;
            if !active {
                return Err(StorageError::new("collection activity is unavailable"));
            }
        }
        let id: String =
            transaction.query_row("SELECT lower(hex(randomblob(16)))", [], |row| row.get(0))?;
        let now = now_utc();
        transaction.execute(
            &format!(
                "INSERT INTO {collection_table}(id, name, row_revision, created_at_utc, updated_at_utc)
                 VALUES(?1, ?2, 1, ?3, ?3)"
            ),
            params![id, name, now],
        )?;
        for (ordinal, activity_id) in activity_ids.iter().enumerate() {
            transaction.execute(
                &format!(
                    "INSERT INTO {member_table}({foreign_key}, activity_id, ordinal)
                     VALUES(?1, ?2, ?3)"
                ),
                params![id, activity_id, ordinal as i64],
            )?;
        }
        bump_revision(&transaction, now)?;
        transaction.commit()?;
        Ok((id, name.to_owned()))
    }

    fn saved_comparisons(&self) -> Result<Vec<SavedComparison>, StorageError> {
        let connection = self.connection()?;
        let mut statement = connection
            .prepare("SELECT id, name FROM saved_comparisons ORDER BY updated_at_utc DESC, id")?;
        let rows = statement
            .query_map([], |row| {
                Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
            })?
            .collect::<Result<Vec<_>, _>>()?;
        drop(statement);
        drop(connection);
        rows.into_iter()
            .map(|(id, name)| {
                let (activities, phone_gps_ids) = self.collection_activities(
                    "saved_comparison_activities",
                    "comparison_id",
                    &id,
                )?;
                Ok(SavedComparison {
                    phone_gps_ids,
                    deltas: comparison_deltas(&activities),
                    activities,
                    id,
                    name,
                })
            })
            .collect()
    }

    fn route_groups(&self) -> Result<Vec<RouteGroup>, StorageError> {
        let connection = self.connection()?;
        let mut statement = connection
            .prepare("SELECT id, name FROM route_groups ORDER BY updated_at_utc DESC, id")?;
        let rows = statement
            .query_map([], |row| {
                Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
            })?
            .collect::<Result<Vec<_>, _>>()?;
        drop(statement);
        drop(connection);
        rows.into_iter()
            .map(|(id, name)| {
                Ok(RouteGroup {
                    activities: self
                        .collection_activities("route_group_activities", "route_group_id", &id)?
                        .0,
                    id,
                    name,
                })
            })
            .collect()
    }

    fn achievements(&self) -> Result<Vec<Achievement>, StorageError> {
        let mut achievements = self.source_lap_achievements()?;
        for activity in self.list_activities()? {
            if activity.duplicate_status != "clear"
                || !matches!(activity.sport.as_str(), "running" | "walking")
            {
                continue;
            }
            if let Some(data) = self.session_metric_data(&activity.id, None)? {
                achievements.extend(effort_achievements(&data));
            }
        }
        let mut best = std::collections::BTreeMap::<String, Achievement>::new();
        for achievement in achievements {
            if best
                .get(&achievement.key)
                .is_none_or(|current| achievement.value < current.value)
            {
                best.insert(achievement.key.clone(), achievement);
            }
        }
        Ok(best.into_values().collect())
    }

    fn source_lap_achievements(&self) -> Result<Vec<Achievement>, StorageError> {
        let connection = self.connection()?;
        let mut statement = connection.prepare(
            "SELECT a.id, s.local_date, s.sport, l.distance_m, l.avg_speed_mps
             FROM activities a
             JOIN source_sessions s ON s.id = a.selected_source_session_id
             JOIN laps l ON l.source_session_id = s.id
             WHERE a.library_status = 'active'
               AND a.duplicate_status = 'clear' AND s.sport IN ('running', 'walking')
               AND s.parser_version NOT LIKE 'phone-recording/%'
               AND l.distance_m > 0 AND l.avg_speed_mps > 0
               AND NOT EXISTS(SELECT 1 FROM activity_removals r WHERE r.activity_id = a.id)
             ORDER BY a.id, l.ordinal",
        )?;
        let rows = statement
            .query_map([], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, String>(2)?,
                    row.get::<_, f64>(3)?,
                    row.get::<_, f64>(4)?,
                ))
            })?
            .collect::<Result<Vec<_>, _>>()?;
        let standards = [
            (400.0, "400 m"),
            (1_000.0, "1 km"),
            (1_609.344, "1 mile"),
            (5_000.0, "5 km"),
        ];
        let mut best = std::collections::BTreeMap::<(String, usize), Achievement>::new();
        for (activity_id, local_date, sport, distance_m, speed_mps) in rows {
            for (index, (standard_m, label)) in standards.iter().enumerate() {
                if (distance_m - standard_m).abs() / standard_m > 0.05 {
                    continue;
                }
                let achievement = Achievement {
                    key: format!("source-lap:{sport}:{standard_m}"),
                    kind: "sourceLap".to_owned(),
                    target: *standard_m,
                    label: format!("Fastest recorded {label} lap"),
                    activity_id: activity_id.clone(),
                    local_date: local_date.clone(),
                    sport: sport.clone(),
                    value: 1_000.0 / speed_mps,
                    unit: "s/km".to_owned(),
                    origin: "recorded".to_owned(),
                    method_version: "source-lap-achievement/v1".to_owned(),
                    definition: format!(
                        "Fastest recorded FIT lap within 5% of {label}; no rolling estimate."
                    ),
                };
                let key = (sport.clone(), index);
                if best
                    .get(&key)
                    .is_none_or(|current| achievement.value < current.value)
                {
                    best.insert(key, achievement);
                }
            }
        }
        Ok(best.into_values().collect())
    }

    fn collection_activities(
        &self,
        member_table: &str,
        foreign_key: &str,
        collection_id: &str,
    ) -> Result<(Vec<ActivityListItem>, Vec<String>), StorageError> {
        let connection = self.connection()?;
        let sql = format!(
            "SELECT a.id, a.row_revision, s.start_time_utc, s.local_date, s.sport, s.sub_sport,
                    s.distance_m, s.timer_seconds, s.elapsed_seconds, s.moving_seconds,
                    (SELECT count(*) FROM laps l WHERE l.source_session_id = s.id),
                    a.duplicate_status, a.note, a.session_rpe, s.parser_version LIKE 'phone-recording/%'
             FROM {member_table} m
             JOIN activities a ON a.id = m.activity_id
             JOIN source_sessions s ON s.id = a.selected_source_session_id
             WHERE m.{foreign_key} = ?1 AND a.library_status = 'active'
               AND NOT EXISTS(SELECT 1 FROM activity_removals r WHERE r.activity_id = a.id)
             ORDER BY m.ordinal"
        );
        let mut statement = connection.prepare(&sql)?;
        let mut phone_gps_ids = Vec::new();
        let rows = statement.query_map([collection_id], |row| {
            if row.get::<_, bool>(14)? {
                phone_gps_ids.push(row.get(0)?);
            }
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
                lap_count: row.get::<_, i64>(10)?.max(0) as usize,
                duplicate_status: row.get(11)?,
                note: row.get(12)?,
                session_rpe: row.get(13)?,
            })
        })?;
        let activities = rows.collect::<Result<Vec<_>, _>>()?;
        Ok((activities, phone_gps_ids))
    }

    pub fn create_shoe(&self, input: &NewShoe) -> Result<Shoe, StorageError> {
        let name = input.name.trim();
        if name.is_empty()
            || input
                .reminder_distance_m
                .is_some_and(|value| !value.is_finite() || value <= 0.0)
        {
            return Err(StorageError::new(
                "shoe name and a positive optional reminder are required",
            ));
        }
        let _guard = self.mutation_guard()?;
        let mut connection = self.connection()?;
        let transaction = connection.transaction()?;
        let id: String =
            transaction.query_row("SELECT lower(hex(randomblob(16)))", [], |row| row.get(0))?;
        let now = now_utc();
        let brand = clean_optional(&input.brand);
        let model = clean_optional(&input.model);
        let notes = clean_optional(&input.notes);
        transaction.execute(
            "INSERT INTO shoes(
                id, name, brand, model, notes, reminder_distance_m,
                archived, row_revision, created_at_utc, updated_at_utc
             ) VALUES(?1, ?2, ?3, ?4, ?5, ?6, 0, 1, ?7, ?7)",
            params![
                id,
                name,
                brand,
                model,
                notes,
                input.reminder_distance_m,
                now
            ],
        )?;
        bump_revision(&transaction, now)?;
        transaction.commit()?;
        Ok(Shoe {
            id,
            name: name.to_owned(),
            brand,
            model,
            notes,
            reminder_distance_m: input.reminder_distance_m,
            archived: false,
            row_revision: 1,
        })
    }

    pub fn archive_shoe(
        &self,
        shoe_id: &str,
        expected_row_revision: i64,
    ) -> Result<i64, StorageError> {
        let _guard = self.mutation_guard()?;
        let mut connection = self.connection()?;
        let transaction = connection.transaction()?;
        let now = now_utc();
        let changed = transaction.execute(
            "UPDATE shoes SET archived = 1, row_revision = row_revision + 1, updated_at_utc = ?1
             WHERE id = ?2 AND row_revision = ?3 AND archived = 0",
            params![now, shoe_id, expected_row_revision],
        )?;
        if changed == 0 {
            return Err(StorageError::new("shoe changed since it was loaded"));
        }
        transaction.execute(
            "UPDATE tracking_preferences SET default_shoe_id = NULL, updated_at_utc = ?1
             WHERE singleton = 1 AND default_shoe_id = ?2",
            params![now, shoe_id],
        )?;
        let revision = bump_revision(&transaction, now)?;
        transaction.commit()?;
        Ok(revision)
    }

    pub fn set_default_shoe(&self, shoe_id: Option<&str>) -> Result<i64, StorageError> {
        let _guard = self.mutation_guard()?;
        let mut connection = self.connection()?;
        let transaction = connection.transaction()?;
        if let Some(shoe_id) = shoe_id {
            let available: bool = transaction.query_row(
                "SELECT EXISTS(SELECT 1 FROM shoes WHERE id = ?1 AND archived = 0)",
                [shoe_id],
                |row| row.get(0),
            )?;
            if !available {
                return Err(StorageError::new(
                    "default shoe does not exist or is archived",
                ));
            }
        }
        let now = now_utc();
        transaction.execute(
            "UPDATE tracking_preferences SET default_shoe_id = ?1, updated_at_utc = ?2 WHERE singleton = 1",
            params![shoe_id, now],
        )?;
        let revision = bump_revision(&transaction, now)?;
        transaction.commit()?;
        Ok(revision)
    }

    pub fn remove_activity(&self, activity_id: &str) -> Result<i64, StorageError> {
        self.set_activity_removed(activity_id, true)
    }

    pub fn restore_activity(&self, activity_id: &str) -> Result<i64, StorageError> {
        self.set_activity_removed(activity_id, false)
    }

    fn set_activity_removed(&self, activity_id: &str, removed: bool) -> Result<i64, StorageError> {
        let _guard = self.mutation_guard()?;
        let mut connection = self.connection()?;
        let transaction = connection.transaction()?;
        let exists: bool = transaction.query_row(
            "SELECT EXISTS(SELECT 1 FROM activities WHERE id = ?1 AND library_status = 'active')",
            [activity_id],
            |row| row.get(0),
        )?;
        if !exists {
            return Err(StorageError::new("active activity does not exist"));
        }
        let now = now_utc();
        let changed = if removed {
            transaction.execute(
                "INSERT INTO activity_removals(activity_id, removed_at_utc)
                 VALUES(?1, ?2) ON CONFLICT(activity_id) DO NOTHING",
                params![activity_id, now],
            )?
        } else {
            transaction.execute(
                "DELETE FROM activity_removals WHERE activity_id = ?1",
                [activity_id],
            )?
        };
        let revision = if changed == 0 {
            transaction.query_row(
                "SELECT dataset_revision FROM workspace_state WHERE singleton = 1",
                [],
                |row| row.get(0),
            )?
        } else {
            bump_revision(&transaction, now)?
        };
        transaction.commit()?;
        Ok(revision)
    }

    pub fn assign_activity_shoe(
        &self,
        activity_id: &str,
        shoe_id: Option<&str>,
    ) -> Result<i64, StorageError> {
        let _guard = self.mutation_guard()?;
        let mut connection = self.connection()?;
        let transaction = connection.transaction()?;
        let active: bool = transaction.query_row(
            "SELECT EXISTS(
                SELECT 1 FROM activities a
                WHERE a.id = ?1 AND a.library_status = 'active'
                  AND NOT EXISTS(SELECT 1 FROM activity_removals r WHERE r.activity_id = a.id)
             )",
            [activity_id],
            |row| row.get(0),
        )?;
        if !active {
            return Err(StorageError::new("active activity does not exist"));
        }
        let now = now_utc();
        if let Some(shoe_id) = shoe_id {
            let available: bool = transaction.query_row(
                "SELECT EXISTS(SELECT 1 FROM shoes WHERE id = ?1 AND archived = 0)",
                [shoe_id],
                |row| row.get(0),
            )?;
            if !available {
                return Err(StorageError::new("shoe does not exist or is archived"));
            }
            transaction.execute(
                "INSERT INTO activity_shoes(activity_id, shoe_id, assigned_at_utc)
                 VALUES(?1, ?2, ?3)
                 ON CONFLICT(activity_id) DO UPDATE
                 SET shoe_id = excluded.shoe_id, assigned_at_utc = excluded.assigned_at_utc",
                params![activity_id, shoe_id, now],
            )?;
        } else {
            transaction.execute(
                "DELETE FROM activity_shoes WHERE activity_id = ?1",
                [activity_id],
            )?;
        }
        let revision = bump_revision(&transaction, now)?;
        transaction.commit()?;
        Ok(revision)
    }

    pub fn activity_shoe(&self, activity_id: &str) -> Result<Option<Shoe>, StorageError> {
        let connection = self.connection()?;
        connection
            .query_row(
                "SELECT s.id, s.name, s.brand, s.model, s.notes,
                        s.reminder_distance_m, s.archived, s.row_revision
                 FROM activity_shoes a JOIN shoes s ON s.id = a.shoe_id
                 WHERE a.activity_id = ?1",
                [activity_id],
                shoe_from_row,
            )
            .optional()
            .map_err(StorageError::from)
    }

    pub fn create_goal(&self, input: &NewGoal) -> Result<GoalDefinition, StorageError> {
        validate_date(&input.effective_date)?;
        let sport = input.sport.trim().to_ascii_lowercase();
        if sport.is_empty() || !input.target.is_finite() || input.target <= 0.0 {
            return Err(StorageError::new(
                "goal sport and positive target are required",
            ));
        }
        let _guard = self.mutation_guard()?;
        let mut connection = self.connection()?;
        let transaction = connection.transaction()?;
        let existing: bool = transaction.query_row(
            "SELECT EXISTS(
                SELECT 1 FROM goals
                WHERE sport = ?1 AND cadence = ?2 AND measure = ?3 AND archived = 0
             )",
            params![sport, input.cadence.as_str(), input.measure.as_str()],
            |row| row.get(0),
        )?;
        if existing {
            return Err(StorageError::new(
                "an active goal already exists for this scope",
            ));
        }
        let id: String =
            transaction.query_row("SELECT lower(hex(randomblob(16)))", [], |row| row.get(0))?;
        let now = now_utc();
        transaction.execute(
            "INSERT INTO goals(
                id, effective_date, sport, cadence, measure, target,
                archived, row_revision, created_at_utc, updated_at_utc
             ) VALUES(?1, ?2, ?3, ?4, ?5, ?6, 0, 1, ?7, ?7)",
            params![
                id,
                input.effective_date,
                sport,
                input.cadence.as_str(),
                input.measure.as_str(),
                input.target,
                now,
            ],
        )?;
        bump_revision(&transaction, now)?;
        transaction.commit()?;
        Ok(GoalDefinition {
            id,
            effective_date: input.effective_date.clone(),
            sport,
            cadence: input.cadence,
            measure: input.measure,
            target: input.target,
            row_revision: 1,
        })
    }

    pub fn archive_goal(
        &self,
        goal_id: &str,
        expected_row_revision: i64,
    ) -> Result<i64, StorageError> {
        let _guard = self.mutation_guard()?;
        let mut connection = self.connection()?;
        let transaction = connection.transaction()?;
        let current_revision: i64 = transaction
            .query_row(
                "SELECT row_revision FROM goals WHERE id = ?1 ORDER BY effective_date DESC LIMIT 1",
                [goal_id],
                |row| row.get(0),
            )
            .map_err(|_| StorageError::new("goal does not exist"))?;
        if current_revision != expected_row_revision {
            return Err(StorageError::new("goal changed since it was loaded"));
        }
        let now = now_utc();
        let changed = transaction.execute(
            "UPDATE goals
             SET archived = 1, row_revision = row_revision + 1, updated_at_utc = ?1
             WHERE id = ?2 AND archived = 0",
            params![now, goal_id],
        )?;
        if changed == 0 {
            return Err(StorageError::new("goal is already archived"));
        }
        let revision = bump_revision(&transaction, now)?;
        transaction.commit()?;
        Ok(revision)
    }

    pub fn revise_goal(&self, input: &GoalRevision) -> Result<GoalDefinition, StorageError> {
        let effective_date = validate_date(&input.effective_date)?;
        if !input.target.is_finite() || input.target <= 0.0 {
            return Err(StorageError::new("goal target must be positive"));
        }
        let _guard = self.mutation_guard()?;
        let mut connection = self.connection()?;
        let transaction = connection.transaction()?;
        let current: (String, String, String, f64, i64, String, bool) = transaction
            .query_row(
                "SELECT sport, cadence, measure, target, row_revision, effective_date, archived
                 FROM goals WHERE id = ?1 ORDER BY effective_date DESC LIMIT 1",
                [&input.id],
                |row| {
                    Ok((
                        row.get(0)?,
                        row.get(1)?,
                        row.get(2)?,
                        row.get(3)?,
                        row.get(4)?,
                        row.get(5)?,
                        row.get(6)?,
                    ))
                },
            )
            .map_err(|_| StorageError::new("goal does not exist"))?;
        if current.6 {
            return Err(StorageError::new("goal is archived"));
        }
        if current.4 != input.expected_row_revision {
            return Err(StorageError::new("goal changed since it was loaded"));
        }
        let current_date = validate_date(&current.5)?;
        if effective_date <= current_date {
            return Err(StorageError::new(
                "goal revision must start after its current version",
            ));
        }
        let now = now_utc();
        let row_revision = current.4 + 1;
        transaction.execute(
            "INSERT INTO goals(
                id, effective_date, sport, cadence, measure, target,
                archived, row_revision, created_at_utc, updated_at_utc
             ) VALUES(?1, ?2, ?3, ?4, ?5, ?6, 0, ?7, ?8, ?8)",
            params![
                input.id,
                input.effective_date,
                current.0,
                current.1,
                current.2,
                input.target,
                row_revision,
                now
            ],
        )?;
        bump_revision(&transaction, now)?;
        transaction.commit()?;
        Ok(GoalDefinition {
            id: input.id.clone(),
            effective_date: input.effective_date.clone(),
            sport: current.0,
            cadence: GoalCadence::parse(&current.1)?,
            measure: GoalMeasure::parse(&current.2)?,
            target: input.target,
            row_revision,
        })
    }

    pub fn tracking_dashboard(&self, on_date: &str) -> Result<TrackingDashboard, StorageError> {
        let on_date = validate_date(on_date)?;
        let connection = self.connection()?;
        let mut statement = connection.prepare(
            "SELECT id, effective_date, sport, cadence, measure, target, row_revision
             FROM goals g
             WHERE archived = 0 AND effective_date <= ?1
               AND NOT EXISTS(
                 SELECT 1 FROM goals newer
                 WHERE newer.id = g.id AND newer.effective_date > g.effective_date
                   AND newer.effective_date <= ?1
               )
             ORDER BY sport, cadence, measure, id",
        )?;
        let goals = statement
            .query_map([on_date.to_string()], |row| {
                let cadence: String = row.get(3)?;
                let measure: String = row.get(4)?;
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, String>(2)?,
                    cadence,
                    measure,
                    row.get::<_, f64>(5)?,
                    row.get::<_, i64>(6)?,
                ))
            })?
            .collect::<Result<Vec<_>, _>>()?;
        drop(statement);

        let mut goal_progress = Vec::with_capacity(goals.len());
        for (id, effective_date, sport, cadence, measure, target, row_revision) in goals {
            let cadence = GoalCadence::parse(&cadence)?;
            let measure = GoalMeasure::parse(&measure)?;
            let (period_start, period_end) = period_bounds(on_date, cadence)?;
            let mut periods = vec![(period_start, period_end)];
            let mut cursor = period_start;
            for _ in 1..6 {
                let previous_date = cursor - Duration::days(1);
                let previous = period_bounds(previous_date, cadence)?;
                periods.push(previous);
                cursor = previous.0;
            }
            periods.reverse();
            let mut history = Vec::new();
            for (start, end) in periods {
                let lookup_date = end.min(on_date);
                let version = connection
                    .query_row(
                        "SELECT target FROM goals
                         WHERE id = ?1 AND archived = 0 AND effective_date <= ?2
                         ORDER BY effective_date DESC LIMIT 1",
                        params![id, lookup_date.to_string()],
                        |row| row.get::<_, f64>(0),
                    )
                    .optional()?;
                let Some(period_target) = version else {
                    continue;
                };
                let (period_value, measured, missing) =
                    activity_totals(&connection, &sport, measure, start, lookup_date)?;
                history.push(GoalPeriodProgress {
                    period_start: start.to_string(),
                    period_end: end.to_string(),
                    value: period_value,
                    target: period_target,
                    measured_activity_count: measured,
                    missing_activity_count: missing,
                });
            }
            let current = history
                .last()
                .cloned()
                .ok_or_else(|| StorageError::new("goal has no effective period"))?;
            let goal = GoalDefinition {
                id,
                effective_date,
                sport: sport.clone(),
                cadence,
                measure,
                target,
                row_revision,
            };
            let source_field = match measure {
                GoalMeasure::Distance => "distance_m",
                GoalMeasure::Duration => "timer_seconds",
            };
            goal_progress.push(GoalProgress {
                goal,
                method_version: "calendar-goal/v2".to_owned(),
                definition: format!(
                    "Sum of recorded selected-source {source_field} for active {sport} activities and manual entries through the review date in each calendar {} period. Excludes removed entries, pending duplicates and missing values.",
                    cadence.as_str()
                ),
                sport,
                period_start: current.period_start,
                period_end: current.period_end,
                value: current.value,
                target: current.target,
                measured_activity_count: current.measured_activity_count,
                missing_activity_count: current.missing_activity_count,
                history,
            });
        }
        let default_shoe_id: Option<String> = connection.query_row(
            "SELECT default_shoe_id FROM tracking_preferences WHERE singleton = 1",
            [],
            |row| row.get(0),
        )?;
        let mut shoe_statement = connection.prepare(
            "SELECT s.id, s.name, s.brand, s.model, s.notes,
                    s.reminder_distance_m, s.archived, s.row_revision,
                    COALESCE(sum(CASE WHEN a.library_status = 'active' AND a.duplicate_status = 'clear' AND ar.activity_id IS NULL THEN ss.distance_m ELSE 0 END), 0),
                    COALESCE(sum(CASE WHEN a.library_status = 'active' AND a.duplicate_status = 'clear' AND ar.activity_id IS NULL AND ss.distance_m IS NOT NULL THEN 1 ELSE 0 END), 0)
             FROM shoes s
             LEFT JOIN activity_shoes ash ON ash.shoe_id = s.id
             LEFT JOIN activities a ON a.id = ash.activity_id
             LEFT JOIN source_sessions ss ON ss.id = a.selected_source_session_id
             LEFT JOIN activity_removals ar ON ar.activity_id = a.id
             GROUP BY s.id
             ORDER BY s.archived, s.name, s.id",
        )?;
        let shoes = shoe_statement
            .query_map([], |row| {
                let shoe = shoe_from_row(row)?;
                let distance_m: f64 = row.get(8)?;
                let activity_count: i64 = row.get(9)?;
                Ok(ShoeUsage {
                    method_version: "shoe-usage/v1".to_owned(),
                    definition: "Usage starts at 0 km; sum of recorded selected-source distance_m for active activities explicitly assigned to this shoe. Removed activities and missing distances are excluded.".to_owned(),
                    is_default: default_shoe_id.as_deref() == Some(shoe.id.as_str()),
                    reminder_reached: shoe
                        .reminder_distance_m
                        .is_some_and(|reminder| distance_m >= reminder),
                    shoe,
                    distance_m,
                    activity_count: activity_count.max(0) as usize,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;
        let saved_comparisons = self.saved_comparisons()?;
        let route_groups = self.route_groups()?;
        let achievements = self.achievements()?;
        let mut assignment_statement = connection.prepare(
            "SELECT ash.activity_id, ash.shoe_id
             FROM activity_shoes ash
             JOIN activities a ON a.id = ash.activity_id
             WHERE a.library_status = 'active'
               AND NOT EXISTS(SELECT 1 FROM activity_removals r WHERE r.activity_id = a.id)
             ORDER BY ash.activity_id",
        )?;
        let activity_shoe_ids = assignment_statement
            .query_map([], |row| {
                Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
            })?
            .collect::<Result<std::collections::BTreeMap<_, _>, _>>()?;
        let has_phone_distance = connection.query_row(
            "SELECT EXISTS(SELECT 1 FROM activities a JOIN source_sessions s ON s.id=a.selected_source_session_id
             WHERE a.library_status='active' AND a.duplicate_status='clear' AND s.distance_m IS NOT NULL
               AND s.parser_version LIKE 'phone-recording/%'
               AND NOT EXISTS(SELECT 1 FROM activity_removals r WHERE r.activity_id=a.id))",
            [],|r|r.get(0))?;
        Ok(TrackingDashboard {
            has_phone_distance,
            goal_progress,
            shoes,
            removed_activities: self.list_removed_activities()?,
            saved_comparisons,
            route_groups,
            achievements,
            activity_shoe_ids,
        })
    }
}

fn comparison_deltas(activities: &[ActivityListItem]) -> Vec<ActivityComparisonDelta> {
    let reference = activities.first();
    activities
        .iter()
        .map(|activity| ActivityComparisonDelta {
            activity_id: activity.id.clone(),
            distance_m: activity.distance_m,
            timer_seconds: activity.timer_seconds,
            pace_seconds_per_km: recorded_pace(activity),
            distance_delta_m: paired_delta(
                activity.distance_m,
                reference.and_then(|item| item.distance_m),
            ),
            timer_delta_seconds: paired_delta(
                activity.timer_seconds,
                reference.and_then(|item| item.timer_seconds),
            ),
            pace_delta_seconds_per_km: paired_delta(
                recorded_pace(activity),
                reference.and_then(recorded_pace),
            ),
        })
        .collect()
}

fn paired_delta(value: Option<f64>, reference: Option<f64>) -> Option<f64> {
    Some(value? - reference?)
}

fn recorded_pace(activity: &ActivityListItem) -> Option<f64> {
    let distance = activity.distance_m?;
    let timer = activity.timer_seconds?;
    (distance.is_finite() && distance > 0.0 && timer.is_finite() && timer > 0.0)
        .then_some(timer * 1_000.0 / distance)
}

fn activity_totals(
    connection: &rusqlite::Connection,
    sport: &str,
    measure: GoalMeasure,
    period_start: NaiveDate,
    period_end: NaiveDate,
) -> Result<(f64, usize, usize), StorageError> {
    let column = match measure {
        GoalMeasure::Distance => "distance_m",
        GoalMeasure::Duration => "duration_seconds",
    };
    let sql = format!(
        "WITH journal AS ({})
         SELECT COALESCE(sum({column}), 0), count({column}), count(*) - count({column})
         FROM journal WHERE sport = ?1 AND local_date BETWEEN ?2 AND ?3",
        crate::storage::activities::TRAINING_SESSIONS
    );
    let (value, measured, missing): (f64, i64, i64) = connection.query_row(
        &sql,
        params![sport, period_start.to_string(), period_end.to_string()],
        |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
    )?;
    Ok((value, measured.max(0) as usize, missing.max(0) as usize))
}

fn shoe_from_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<Shoe> {
    Ok(Shoe {
        id: row.get(0)?,
        name: row.get(1)?,
        brand: row.get(2)?,
        model: row.get(3)?,
        notes: row.get(4)?,
        reminder_distance_m: row.get(5)?,
        archived: row.get::<_, i64>(6)? != 0,
        row_revision: row.get(7)?,
    })
}

fn clean_optional(value: &Option<String>) -> Option<String> {
    value
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_owned)
}

fn validate_date(value: &str) -> Result<NaiveDate, StorageError> {
    NaiveDate::parse_from_str(value, "%Y-%m-%d")
        .map_err(|_| StorageError::new("date must be a real YYYY-MM-DD calendar date"))
}

fn effort_achievements(data: &SessionMetricData) -> Vec<Achievement> {
    // The phone's session and lap estimates use the same GPS fixes as the
    // reconstruction. Agreement cannot establish a personal best.
    if data.phone_gps().is_some() {
        return Vec::new();
    }
    let report = activity_metrics(data);
    let mut achievements = Vec::new();
    for result in report.duration_efforts {
        let (Some(speed), Some(coverage)) = (result.value, result.coverage) else {
            continue;
        };
        let duration = coverage.total_seconds.round() as i64;
        achievements.push(Achievement {
            key: format!("duration:{}:{duration}", data.session.sport),
            kind: "durationEffort".to_owned(),
            target: coverage.total_seconds,
            label: format!("Best {} effort", format_duration_label(duration)),
            activity_id: data.session.activity_id.clone(),
            local_date: data.session.local_date.clone(),
            sport: data.session.sport.clone(),
            value: 1_000.0 / speed,
            unit: "s/km".to_owned(),
            origin: metric_origin_label(result.origin).to_owned(),
            method_version: format!(
                "{}/v{}",
                result.provenance.method, result.provenance.method_version
            ),
            definition: format!(
                "Fastest continuous eligible {} window; display uses complete source intervals.",
                format_duration_label(duration)
            ),
        });
    }

    let timeline = build_timeline(
        &data.samples,
        &data.timer_events,
        data.session.start_time_utc,
        data.session.end_time_utc,
        data.session.timer_seconds,
        data.session.elapsed_seconds,
    );
    let laps = data
        .laps
        .iter()
        .filter_map(|lap| {
            Some(LapBounds {
                ordinal: lap.ordinal,
                start_timestamp: lap.start_time_utc?,
                end_timestamp: lap.end_time_utc?,
                distance_m: lap.distance_m,
            })
        })
        .collect::<Vec<_>>();
    let distance = reconstruct_distance(&data.session, &timeline, &data.samples, &laps);
    if distance.eligible_for_records {
        for (target_m, label) in [(1_000.0, "1 km"), (1_609.344, "1 mile"), (5_000.0, "5 km")] {
            let Some(seconds) = rolling_distance_seconds(&distance.intervals, target_m) else {
                continue;
            };
            achievements.push(Achievement {
                key: format!("rolling-distance:{}:{target_m}", data.session.sport),
                kind: "rollingDistance".to_owned(),
target:target_m,
                label: format!("Best rolling {label}"),
                activity_id: data.session.activity_id.clone(),
                local_date: data.session.local_date.clone(),
                sport: data.session.sport.clone(),
                value: seconds,
                unit: "s".to_owned(),
                origin: if distance.recorded_samples {
                    "calculated".to_owned()
                } else {
                    "estimated".to_owned()
                },
                method_version: "rolling-distance-effort/v1".to_owned(),
                definition: format!(
                    "Fastest continuous eligible {label} window; gaps are never crossed and reconstructed distance must pass session and lap residual gates."
                ),
            });
        }
    }
    achievements
}

fn metric_origin_label(origin: MetricOrigin) -> &'static str {
    match origin {
        MetricOrigin::Recorded => "recorded",
        MetricOrigin::Calculated => "calculated",
        MetricOrigin::Estimated => "estimated",
    }
}

fn format_duration_label(seconds: i64) -> String {
    if seconds % 60 == 0 {
        format!("{} min", seconds / 60)
    } else {
        format!("{seconds} s")
    }
}

fn rolling_distance_seconds(
    intervals: &[crate::metrics::distance::DistanceInterval],
    target_m: f64,
) -> Option<f64> {
    let mut best: Option<f64> = None;
    for start_index in 0..intervals.len() {
        let start = &intervals[start_index];
        if start.source == "gap" || start.distance_m <= 0.0 {
            continue;
        }
        let mut distance = 0.0;
        let mut seconds = 0.0;
        let mut previous_end = start.start_timestamp;
        for interval in &intervals[start_index..] {
            if interval.source == "gap"
                || interval.start_timestamp != previous_end
                || interval.distance_m <= 0.0
            {
                break;
            }
            let duration = (interval.end_timestamp - interval.start_timestamp) as f64;
            if duration <= 0.0 {
                break;
            }
            if distance + interval.distance_m >= target_m {
                let remaining = target_m - distance;
                seconds += duration * remaining / interval.distance_m;
                best = Some(best.map_or(seconds, |current| current.min(seconds)));
                break;
            }
            distance += interval.distance_m;
            seconds += duration;
            previous_end = interval.end_timestamp;
        }
    }
    for end_index in 0..intervals.len() {
        let end = &intervals[end_index];
        if end.source == "gap" || end.distance_m <= 0.0 {
            continue;
        }
        let mut distance = 0.0;
        let mut seconds = 0.0;
        let mut next_start = end.end_timestamp;
        for interval in intervals[..=end_index].iter().rev() {
            if interval.source == "gap"
                || interval.end_timestamp != next_start
                || interval.distance_m <= 0.0
            {
                break;
            }
            let duration = (interval.end_timestamp - interval.start_timestamp) as f64;
            if duration <= 0.0 {
                break;
            }
            if distance + interval.distance_m >= target_m {
                let remaining = target_m - distance;
                seconds += duration * remaining / interval.distance_m;
                best = Some(best.map_or(seconds, |current| current.min(seconds)));
                break;
            }
            distance += interval.distance_m;
            seconds += duration;
            next_start = interval.start_timestamp;
        }
    }
    best
}

fn period_bounds(
    date: NaiveDate,
    cadence: GoalCadence,
) -> Result<(NaiveDate, NaiveDate), StorageError> {
    let bounds = match cadence {
        GoalCadence::Weekly => {
            let start = date - Duration::days(date.weekday().num_days_from_monday().into());
            (start, start + Duration::days(6))
        }
        GoalCadence::Monthly => {
            let start = date.with_day(1).expect("day one exists");
            let next = if date.month() == 12 {
                NaiveDate::from_ymd_opt(date.year() + 1, 1, 1)
            } else {
                NaiveDate::from_ymd_opt(date.year(), date.month() + 1, 1)
            }
            .ok_or_else(|| StorageError::new("goal period is outside the supported date range"))?;
            (start, next - Duration::days(1))
        }
        GoalCadence::Annual => {
            let start = NaiveDate::from_ymd_opt(date.year(), 1, 1).ok_or_else(|| {
                StorageError::new("goal year is outside the supported date range")
            })?;
            let end = NaiveDate::from_ymd_opt(date.year(), 12, 31).ok_or_else(|| {
                StorageError::new("goal year is outside the supported date range")
            })?;
            (start, end)
        }
    };
    Ok(bounds)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::metrics::{
        MetricSample, MetricSession, distance::DistanceInterval, report::SessionMetricData,
    };

    #[test]
    fn rolling_distance_effort_uses_one_continuous_eligible_distance_run() {
        let intervals = vec![
            distance_interval(0, 100, 500.0, "recorded"),
            distance_interval(100, 200, 500.0, "recorded"),
            distance_interval(200, 300, 0.0, "gap"),
            distance_interval(300, 400, 600.0, "recorded"),
        ];

        assert_eq!(rolling_distance_seconds(&intervals, 1_000.0), Some(200.0));
        assert_eq!(rolling_distance_seconds(&intervals, 1_100.0), None);
    }

    #[test]
    fn rolling_distance_effort_can_start_inside_a_slower_interval() {
        let intervals = vec![
            distance_interval(0, 100, 900.0, "recorded"),
            distance_interval(100, 110, 200.0, "recorded"),
        ];

        let seconds = rolling_distance_seconds(&intervals, 1_000.0).expect("eligible effort");
        assert!((seconds - (10.0 + 100.0 * 800.0 / 900.0)).abs() < 1e-9);
    }

    #[test]
    fn eligible_activity_produces_distinct_duration_and_rolling_achievements() {
        let samples = (0..=360)
            .map(|ordinal| MetricSample {
                timestamp_utc: ordinal * 5,
                heart_rate_bpm: None,
                speed_mps: Some(10.0 / 3.0),
                raw_cadence: None,
                step_length_mm: None,
                altitude_m: None,
                position_lat_semicircles: None,
                position_long_semicircles: None,
                distance_m: Some(ordinal as f64 * 5_000.0 / 300.0),
            })
            .collect();
        let data = SessionMetricData {
            session: MetricSession {
                source_session_id: "session".to_owned(),
                activity_id: "activity".to_owned(),
                local_date: "2024-04-12".to_owned(),
                sport: "running".to_owned(),
                start_time_utc: 0,
                end_time_utc: 1_800,
                distance_m: Some(6_000.0),
                timer_seconds: Some(1_800.0),
                elapsed_seconds: Some(1_800.0),
                session_rpe: None,
                raw_avg_cadence: None,
                raw_avg_step_length_mm: None,
                lap_distances_m: Vec::new(),
            },
            samples,
            timer_events: Vec::new(),
            laps: Vec::new(),
            profile: None,
            source_metadata: Vec::new(),
        };

        let achievements = effort_achievements(&data);
        assert!(
            achievements
                .iter()
                .any(|item| item.kind == "durationEffort")
        );
        assert!(
            achievements
                .iter()
                .any(|item| item.kind == "rollingDistance")
        );
        assert!(
            achievements
                .iter()
                .all(|item| !item.method_version.is_empty())
        );
        let mut phone = data;
        phone.source_metadata = crate::metrics::report::source_metadata_from_fields(
            "{}",
            &phone.session,
            crate::import::phone::VERSION,
        );
        assert!(effort_achievements(&phone).is_empty());
    }

    fn distance_interval(
        start_timestamp: i64,
        end_timestamp: i64,
        distance_m: f64,
        source: &'static str,
    ) -> DistanceInterval {
        DistanceInterval {
            start_timestamp,
            end_timestamp,
            distance_m,
            altitude_start_m: None,
            altitude_end_m: None,
            source,
        }
    }
}
