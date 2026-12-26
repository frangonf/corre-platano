-- First prescription for a plan and journal entry. Retain across unlink/undo.
-- Only a live, eligible link can expose a review.
CREATE TABLE IF NOT EXISTS execution_prescriptions (
    plan_id TEXT NOT NULL REFERENCES plans(id) ON DELETE CASCADE,
    activity_id TEXT NOT NULL,
    sport TEXT NOT NULL,
    blocks_json TEXT NOT NULL,
    structure_key TEXT NOT NULL,
    snapshot_at_link INTEGER NOT NULL CHECK(snapshot_at_link IN (0,1)),
    lineage_json TEXT,
    PRIMARY KEY (plan_id, activity_id)
) STRICT;

CREATE INDEX IF NOT EXISTS execution_structure_idx
ON execution_prescriptions(structure_key, sport);

-- Keep corrections tied to the exact recording and algorithm that produced
-- the interval indices. Never reinterpret them against a different source.
CREATE TABLE IF NOT EXISTS execution_reviews (
    plan_id TEXT NOT NULL,
    activity_id TEXT NOT NULL,
    source_session_id TEXT NOT NULL REFERENCES source_sessions(id) ON DELETE CASCADE,
    method TEXT NOT NULL,
    intervals_json TEXT NOT NULL,
    matches_json TEXT NOT NULL,
    revision INTEGER NOT NULL CHECK(revision > 0),
    PRIMARY KEY (plan_id, activity_id, source_session_id, method),
    FOREIGN KEY (plan_id, activity_id) REFERENCES execution_prescriptions(plan_id, activity_id) ON DELETE CASCADE
) STRICT;
