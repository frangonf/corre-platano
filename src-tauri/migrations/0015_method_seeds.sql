-- Pre-v15 load_seeds have no known method. Preserve them for review only.
CREATE TABLE IF NOT EXISTS method_load_seeds (
    method TEXT PRIMARY KEY CHECK(method IN ('hr-reserve-trimp', 'session-rpe')),
    effective_date TEXT NOT NULL,
    ctl REAL NOT NULL CHECK(ctl >= 0),
    atl REAL NOT NULL CHECK(atl >= 0),
    created_at_utc INTEGER NOT NULL
) STRICT;
