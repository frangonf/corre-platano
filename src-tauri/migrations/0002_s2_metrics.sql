CREATE TABLE athlete_profile_entries (
    effective_date TEXT PRIMARY KEY,
    resting_hr_bpm INTEGER NOT NULL CHECK (resting_hr_bpm > 0),
    max_hr_bpm INTEGER NOT NULL CHECK (max_hr_bpm > 0),
    zone1_max_bpm INTEGER NOT NULL CHECK (zone1_max_bpm > 0),
    zone2_max_bpm INTEGER NOT NULL CHECK (zone2_max_bpm > 0),
    zone3_max_bpm INTEGER NOT NULL CHECK (zone3_max_bpm > 0),
    zone4_max_bpm INTEGER NOT NULL CHECK (zone4_max_bpm > 0),
    cadence_unit TEXT NOT NULL CHECK (cadence_unit IN ('steps', 'strides')),
    created_at_utc INTEGER NOT NULL,
    updated_at_utc INTEGER NOT NULL
) STRICT;

CREATE TABLE load_seeds (
    effective_date TEXT PRIMARY KEY,
    ctl REAL NOT NULL CHECK (ctl >= 0),
    atl REAL NOT NULL CHECK (atl >= 0),
    created_at_utc INTEGER NOT NULL
) STRICT;

CREATE TABLE daily_load_rows (
    method TEXT NOT NULL,
    local_date TEXT NOT NULL,
    load REAL NOT NULL,
    ctl REAL NOT NULL,
    atl REAL NOT NULL,
    tsb REAL NOT NULL,
    day_kind TEXT NOT NULL CHECK (day_kind IN ('no_entry', 'known_partial', 'full')),
    dataset_revision INTEGER NOT NULL,
    method_version TEXT NOT NULL,
    profile_version TEXT NOT NULL,
    computed_at_utc INTEGER NOT NULL,
    PRIMARY KEY(method, local_date)
) STRICT;
