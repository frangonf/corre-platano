CREATE TABLE shoes (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL CHECK (length(trim(name)) > 0),
    brand TEXT,
    model TEXT,
    notes TEXT,
    reminder_distance_m REAL CHECK (reminder_distance_m IS NULL OR reminder_distance_m > 0),
    archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
    row_revision INTEGER NOT NULL DEFAULT 1 CHECK (row_revision > 0),
    created_at_utc INTEGER NOT NULL,
    updated_at_utc INTEGER NOT NULL
) STRICT;

CREATE TABLE tracking_preferences (
    singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
    default_shoe_id TEXT REFERENCES shoes(id) ON DELETE SET NULL,
    updated_at_utc INTEGER NOT NULL
) STRICT;

INSERT INTO tracking_preferences(singleton, default_shoe_id, updated_at_utc)
VALUES(1, NULL, unixepoch());

CREATE TABLE activity_shoes (
    activity_id TEXT PRIMARY KEY REFERENCES activities(id) ON DELETE CASCADE,
    shoe_id TEXT NOT NULL REFERENCES shoes(id) ON DELETE RESTRICT,
    assigned_at_utc INTEGER NOT NULL
) STRICT;

CREATE INDEX activity_shoes_shoe_idx ON activity_shoes(shoe_id);

CREATE TRIGGER assign_default_shoe_after_activity_insert
AFTER INSERT ON activities
WHEN NEW.library_status = 'active'
BEGIN
    INSERT INTO activity_shoes(activity_id, shoe_id, assigned_at_utc)
    SELECT NEW.id, default_shoe_id, unixepoch()
    FROM tracking_preferences
    WHERE singleton = 1 AND default_shoe_id IS NOT NULL;
END;
