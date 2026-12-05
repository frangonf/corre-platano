CREATE TABLE schema_migrations (
    version INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    checksum TEXT NOT NULL,
    applied_at_utc INTEGER NOT NULL
) STRICT;

CREATE TABLE workspace_state (
    singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
    dataset_revision INTEGER NOT NULL DEFAULT 0 CHECK (dataset_revision >= 0),
    library_timezone TEXT NOT NULL,
    created_at_utc INTEGER NOT NULL,
    updated_at_utc INTEGER NOT NULL
) STRICT;

CREATE TABLE original_files (
    sha256 TEXT PRIMARY KEY CHECK (length(sha256) = 64),
    byte_length INTEGER NOT NULL CHECK (byte_length > 0),
    storage_name TEXT NOT NULL UNIQUE,
    source_name TEXT,
    manufacturer TEXT,
    product_name TEXT,
    first_imported_at_utc INTEGER NOT NULL
) STRICT;

CREATE TABLE source_sessions (
    id TEXT PRIMARY KEY,
    original_sha256 TEXT NOT NULL REFERENCES original_files(sha256) ON DELETE RESTRICT,
    session_ordinal INTEGER NOT NULL CHECK (session_ordinal >= 0),
    message_index INTEGER,
    parser_version TEXT NOT NULL,
    start_time_utc INTEGER NOT NULL,
    end_time_utc INTEGER NOT NULL CHECK (end_time_utc >= start_time_utc),
    local_date TEXT NOT NULL,
    local_date_source_json TEXT NOT NULL,
    sport TEXT NOT NULL,
    sub_sport TEXT,
    distance_m REAL,
    timer_seconds REAL,
    elapsed_seconds REAL,
    moving_seconds REAL,
    source_avg_speed_mps REAL,
    avg_heart_rate_bpm INTEGER,
    max_heart_rate_bpm INTEGER,
    calories INTEGER,
    total_ascent_m INTEGER,
    total_descent_m INTEGER,
    raw_avg_cadence INTEGER,
    raw_max_cadence INTEGER,
    raw_fields_json TEXT NOT NULL,
    UNIQUE(original_sha256, session_ordinal)
) STRICT;

CREATE INDEX source_sessions_start_idx ON source_sessions(start_time_utc DESC);
CREATE INDEX source_sessions_semantic_idx ON source_sessions(sport, start_time_utc);

CREATE TABLE activities (
    id TEXT PRIMARY KEY,
    selected_source_session_id TEXT NOT NULL REFERENCES source_sessions(id) ON DELETE RESTRICT,
    library_status TEXT NOT NULL DEFAULT 'active' CHECK (library_status IN ('active', 'linked')),
    note TEXT,
    session_rpe INTEGER CHECK (session_rpe BETWEEN 0 AND 10),
    duplicate_status TEXT NOT NULL DEFAULT 'clear' CHECK (duplicate_status IN ('clear', 'needs_review')),
    row_revision INTEGER NOT NULL DEFAULT 1 CHECK (row_revision > 0),
    created_at_utc INTEGER NOT NULL,
    updated_at_utc INTEGER NOT NULL
) STRICT;

CREATE TABLE activity_sources (
    activity_id TEXT NOT NULL REFERENCES activities(id) ON DELETE CASCADE,
    source_session_id TEXT NOT NULL UNIQUE REFERENCES source_sessions(id) ON DELETE RESTRICT,
    linked_at_utc INTEGER NOT NULL,
    PRIMARY KEY(activity_id, source_session_id)
) STRICT;

CREATE TABLE source_choices (
    activity_id TEXT PRIMARY KEY REFERENCES activities(id) ON DELETE CASCADE,
    source_session_id TEXT NOT NULL UNIQUE REFERENCES source_sessions(id) ON DELETE RESTRICT,
    chosen_at_utc INTEGER NOT NULL,
    dataset_revision INTEGER NOT NULL CHECK (dataset_revision > 0)
) STRICT;

CREATE TABLE laps (
    source_session_id TEXT NOT NULL REFERENCES source_sessions(id) ON DELETE CASCADE,
    ordinal INTEGER NOT NULL CHECK (ordinal >= 0),
    message_index INTEGER,
    start_time_utc INTEGER,
    end_time_utc INTEGER,
    distance_m REAL,
    timer_seconds REAL,
    elapsed_seconds REAL,
    avg_speed_mps REAL,
    avg_heart_rate_bpm INTEGER,
    trigger TEXT,
    raw_fields_json TEXT NOT NULL,
    PRIMARY KEY(source_session_id, ordinal)
) STRICT;

CREATE TABLE samples (
    source_session_id TEXT NOT NULL REFERENCES source_sessions(id) ON DELETE CASCADE,
    ordinal INTEGER NOT NULL CHECK (ordinal >= 0),
    timestamp_utc INTEGER NOT NULL,
    heart_rate_bpm INTEGER,
    speed_mps REAL,
    raw_cadence INTEGER,
    altitude_m REAL,
    position_lat_semicircles INTEGER,
    position_long_semicircles INTEGER,
    distance_m REAL,
    step_length_mm REAL,
    raw_fields_json TEXT NOT NULL,
    PRIMARY KEY(source_session_id, ordinal)
) STRICT;

CREATE INDEX samples_time_idx ON samples(source_session_id, timestamp_utc);

CREATE TABLE timer_events (
    source_session_id TEXT NOT NULL REFERENCES source_sessions(id) ON DELETE CASCADE,
    ordinal INTEGER NOT NULL CHECK (ordinal >= 0),
    timestamp_utc INTEGER NOT NULL,
    event TEXT,
    event_type TEXT,
    raw_fields_json TEXT NOT NULL,
    PRIMARY KEY(source_session_id, ordinal)
) STRICT;

CREATE TABLE semantic_duplicate_candidates (
    id INTEGER PRIMARY KEY,
    existing_activity_id TEXT NOT NULL REFERENCES activities(id) ON DELETE CASCADE,
    candidate_activity_id TEXT NOT NULL REFERENCES activities(id) ON DELETE CASCADE,
    evidence_json TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'kept_separate', 'same_workout')),
    created_at_utc INTEGER NOT NULL,
    resolved_at_utc INTEGER,
    UNIQUE(existing_activity_id, candidate_activity_id)
) STRICT;

CREATE INDEX semantic_duplicates_status_idx ON semantic_duplicate_candidates(status, created_at_utc);

CREATE TABLE import_jobs (
    id INTEGER PRIMARY KEY,
    status TEXT NOT NULL CHECK (status IN ('queued', 'running', 'completed', 'completedWithErrors', 'cancelled', 'interrupted')),
    cancel_requested INTEGER NOT NULL DEFAULT 0 CHECK (cancel_requested IN (0, 1)),
    total_files INTEGER NOT NULL CHECK (total_files > 0),
    completed_files INTEGER NOT NULL DEFAULT 0 CHECK (completed_files >= 0 AND completed_files <= total_files),
    created_at_utc INTEGER NOT NULL,
    started_at_utc INTEGER,
    finished_at_utc INTEGER
) STRICT;

CREATE TABLE import_job_items (
    job_id INTEGER NOT NULL REFERENCES import_jobs(id) ON DELETE CASCADE,
    ordinal INTEGER NOT NULL CHECK (ordinal >= 0),
    source_name TEXT NOT NULL,
    staging_name TEXT,
    status TEXT NOT NULL CHECK (status IN ('queued', 'running', 'imported', 'exactDuplicate', 'failed', 'cancelled', 'interrupted')),
    result_json TEXT,
    error_message TEXT,
    PRIMARY KEY(job_id, ordinal)
) STRICT;

CREATE INDEX import_jobs_status_idx ON import_jobs(status, created_at_utc);
