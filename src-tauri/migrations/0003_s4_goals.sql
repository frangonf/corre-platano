CREATE TABLE goals (
    id TEXT NOT NULL,
    effective_date TEXT NOT NULL,
    sport TEXT NOT NULL,
    cadence TEXT NOT NULL CHECK (cadence IN ('weekly', 'monthly', 'annual')),
    measure TEXT NOT NULL CHECK (measure IN ('distance', 'duration')),
    target REAL NOT NULL CHECK (target > 0),
    archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
    row_revision INTEGER NOT NULL DEFAULT 1 CHECK (row_revision > 0),
    created_at_utc INTEGER NOT NULL,
    updated_at_utc INTEGER NOT NULL,
    PRIMARY KEY(id, effective_date)
) STRICT;

CREATE INDEX goals_scope_idx
ON goals(sport, cadence, measure, effective_date DESC);
