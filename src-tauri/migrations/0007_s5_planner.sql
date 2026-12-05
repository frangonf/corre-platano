CREATE TABLE calendar_state (
    singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
    calendar_revision INTEGER NOT NULL DEFAULT 0 CHECK (calendar_revision >= 0),
    updated_at_utc INTEGER NOT NULL
) STRICT;

INSERT INTO calendar_state(singleton, calendar_revision, updated_at_utc)
VALUES(1, 0, unixepoch());

CREATE TABLE workout_definitions (
    id TEXT PRIMARY KEY,
    created_at_utc INTEGER NOT NULL
) STRICT;

CREATE TABLE plans (
    id TEXT PRIMARY KEY,
    workout_definition_id TEXT NOT NULL UNIQUE REFERENCES workout_definitions(id) ON DELETE RESTRICT,
    local_date TEXT NOT NULL,
    local_time TEXT,
    sport TEXT NOT NULL CHECK (length(trim(sport)) > 0),
    title TEXT,
    notes TEXT,
    target_rpe INTEGER CHECK (target_rpe BETWEEN 0 AND 10),
    status TEXT NOT NULL DEFAULT 'planned' CHECK (status IN ('planned', 'completed', 'skipped', 'cancelled')),
    row_revision INTEGER NOT NULL DEFAULT 1 CHECK (row_revision > 0),
    deleted INTEGER NOT NULL DEFAULT 0 CHECK (deleted IN (0, 1)),
    created_at_utc INTEGER NOT NULL,
    updated_at_utc INTEGER NOT NULL
) STRICT;

CREATE INDEX plans_calendar_idx ON plans(local_date, local_time, id);

CREATE TABLE plan_templates (
    id TEXT PRIMARY KEY,
    workout_definition_id TEXT NOT NULL UNIQUE REFERENCES workout_definitions(id) ON DELETE RESTRICT,
    name TEXT NOT NULL CHECK (length(trim(name)) > 0),
    sport TEXT NOT NULL CHECK (length(trim(sport)) > 0),
    title TEXT,
    notes TEXT,
    target_rpe INTEGER CHECK (target_rpe BETWEEN 0 AND 10),
    row_revision INTEGER NOT NULL DEFAULT 1 CHECK (row_revision > 0),
    archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
    created_at_utc INTEGER NOT NULL,
    updated_at_utc INTEGER NOT NULL
) STRICT;

CREATE TABLE workout_items (
    id TEXT PRIMARY KEY,
    workout_definition_id TEXT NOT NULL REFERENCES workout_definitions(id) ON DELETE CASCADE,
    parent_repeat_id TEXT REFERENCES workout_items(id) ON DELETE CASCADE,
    ordinal INTEGER NOT NULL CHECK (ordinal >= 0),
    kind TEXT NOT NULL CHECK (kind IN ('step', 'repeat')),
    repeat_count INTEGER CHECK (repeat_count IS NULL OR repeat_count BETWEEN 2 AND 50),
    role TEXT CHECK (role IS NULL OR role IN ('warmup', 'work', 'recovery', 'cooldown')),
    target_kind TEXT CHECK (target_kind IS NULL OR target_kind IN ('duration', 'distance')),
    target_value REAL CHECK (target_value IS NULL OR target_value > 0),
    intensity_kind TEXT CHECK (intensity_kind IS NULL OR intensity_kind IN ('pace', 'heartRate', 'heartRateZone')),
    intensity_low REAL,
    intensity_high REAL
) STRICT;

CREATE INDEX workout_items_definition_idx
ON workout_items(workout_definition_id, parent_repeat_id, ordinal);

CREATE TABLE manual_activities (
    id TEXT PRIMARY KEY,
    local_date TEXT NOT NULL,
    local_time TEXT,
    sport TEXT NOT NULL CHECK (length(trim(sport)) > 0),
    duration_seconds REAL NOT NULL CHECK (duration_seconds > 0),
    distance_m REAL CHECK (distance_m IS NULL OR distance_m > 0),
    session_rpe INTEGER CHECK (session_rpe BETWEEN 0 AND 10),
    note TEXT,
    shoe_id TEXT REFERENCES shoes(id) ON DELETE RESTRICT,
    row_revision INTEGER NOT NULL DEFAULT 1 CHECK (row_revision > 0),
    removed INTEGER NOT NULL DEFAULT 0 CHECK (removed IN (0, 1)),
    replaced INTEGER NOT NULL DEFAULT 0 CHECK (replaced IN (0, 1)),
    created_at_utc INTEGER NOT NULL,
    updated_at_utc INTEGER NOT NULL
) STRICT;

CREATE INDEX manual_activities_date_idx ON manual_activities(local_date, id);

CREATE TABLE plan_actual_links (
    plan_id TEXT NOT NULL REFERENCES plans(id) ON DELETE CASCADE,
    activity_id TEXT NOT NULL UNIQUE,
    linked_at_utc INTEGER NOT NULL,
    PRIMARY KEY(plan_id, activity_id)
) STRICT;

CREATE INDEX plan_actual_links_plan_idx ON plan_actual_links(plan_id, linked_at_utc);

CREATE TABLE planner_idempotency (
    idempotency_key TEXT PRIMARY KEY CHECK (length(trim(idempotency_key)) > 0),
    operation TEXT NOT NULL,
    request_json TEXT NOT NULL,
    response_json TEXT NOT NULL,
    inverse_json TEXT,
    undone_at_utc INTEGER,
    created_at_utc INTEGER NOT NULL
) STRICT;

CREATE TRIGGER prune_planner_idempotency_after_insert
AFTER INSERT ON planner_idempotency
BEGIN
    DELETE FROM planner_idempotency
    WHERE rowid IN (
        SELECT rowid
        FROM planner_idempotency
        ORDER BY created_at_utc DESC, rowid DESC
        LIMIT -1 OFFSET 200
    );
END;

CREATE TABLE planning_context (
    singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
    availability_json TEXT NOT NULL DEFAULT '[]',
    key_dates_json TEXT NOT NULL DEFAULT '[]',
    preferences TEXT,
    constraints_text TEXT,
    row_revision INTEGER NOT NULL DEFAULT 0 CHECK (row_revision >= 0),
    updated_at_utc INTEGER NOT NULL
) STRICT;

INSERT INTO planning_context(singleton, updated_at_utc)
VALUES(1, unixepoch());
