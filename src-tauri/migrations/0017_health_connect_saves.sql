-- A saved Health Connect key blocks another save of the same session. Keep it
-- when the undo history is pruned.
DROP TRIGGER IF EXISTS prune_planner_idempotency_after_insert;

CREATE TRIGGER prune_planner_idempotency_after_insert
AFTER INSERT ON planner_idempotency
BEGIN
    DELETE FROM planner_idempotency
    WHERE rowid IN (
        SELECT rowid
        FROM planner_idempotency
        WHERE idempotency_key NOT GLOB 'hc-*'
          AND idempotency_key NOT IN (
            SELECT apply_idempotency_key
            FROM coach_proposals
            WHERE apply_idempotency_key IS NOT NULL
        )
        ORDER BY created_at_utc DESC, rowid DESC
        LIMIT -1 OFFSET 200
    );
END;
