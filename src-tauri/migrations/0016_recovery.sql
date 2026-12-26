-- Deliberately separate from activity notes, planner context and Coach inputs.
-- Revisions are opaque per write, including a re-creation after deletion.
CREATE TABLE IF NOT EXISTS recovery_entries (
    local_date TEXT PRIMARY KEY NOT NULL,
    revision TEXT NOT NULL,
    updated_at_utc INTEGER NOT NULL,
    entry_json TEXT NOT NULL CHECK(json_valid(entry_json))
) STRICT;
