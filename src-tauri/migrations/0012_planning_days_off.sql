-- ISO weekdays, Monday = 1. Existing preferences remain free text.
CREATE TABLE IF NOT EXISTS planning_days_off (
    weekday INTEGER PRIMARY KEY CHECK (weekday BETWEEN 1 AND 7)
) STRICT;
