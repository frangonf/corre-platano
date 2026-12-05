CREATE TABLE activity_removals (
    activity_id TEXT PRIMARY KEY REFERENCES activities(id) ON DELETE CASCADE,
    removed_at_utc INTEGER NOT NULL
) STRICT;
