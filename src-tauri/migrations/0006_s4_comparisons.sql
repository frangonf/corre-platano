CREATE TABLE saved_comparisons (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL CHECK (length(trim(name)) > 0),
    row_revision INTEGER NOT NULL DEFAULT 1 CHECK (row_revision > 0),
    created_at_utc INTEGER NOT NULL,
    updated_at_utc INTEGER NOT NULL
) STRICT;

CREATE TABLE saved_comparison_activities (
    comparison_id TEXT NOT NULL REFERENCES saved_comparisons(id) ON DELETE CASCADE,
    activity_id TEXT NOT NULL REFERENCES activities(id) ON DELETE CASCADE,
    ordinal INTEGER NOT NULL CHECK (ordinal >= 0),
    PRIMARY KEY(comparison_id, activity_id),
    UNIQUE(comparison_id, ordinal)
) STRICT;

CREATE TABLE route_groups (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL CHECK (length(trim(name)) > 0),
    row_revision INTEGER NOT NULL DEFAULT 1 CHECK (row_revision > 0),
    created_at_utc INTEGER NOT NULL,
    updated_at_utc INTEGER NOT NULL
) STRICT;

CREATE TABLE route_group_activities (
    route_group_id TEXT NOT NULL REFERENCES route_groups(id) ON DELETE CASCADE,
    activity_id TEXT NOT NULL REFERENCES activities(id) ON DELETE CASCADE,
    ordinal INTEGER NOT NULL CHECK (ordinal >= 0),
    PRIMARY KEY(route_group_id, activity_id),
    UNIQUE(route_group_id, ordinal)
) STRICT;
