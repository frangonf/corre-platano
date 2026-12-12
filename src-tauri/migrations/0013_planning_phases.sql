-- Explicit inclusive calendar ranges. No phase is inferred from workouts or events.
CREATE TABLE IF NOT EXISTS planning_phases (
    start_date TEXT PRIMARY KEY,
    end_date TEXT NOT NULL CHECK (end_date >= start_date),
    name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 80)
) STRICT;
