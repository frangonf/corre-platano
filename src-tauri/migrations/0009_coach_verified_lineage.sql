-- Do not backfill: older assistant messages and runs may have incomplete lineage.
-- IF NOT EXISTS preserves markers created by the previous schema-8 implementation.
CREATE TABLE IF NOT EXISTS coach_verified_messages (
    id TEXT PRIMARY KEY REFERENCES coach_messages(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS coach_verified_runs (
    id TEXT PRIMARY KEY REFERENCES coach_runs(id) ON DELETE CASCADE
);
