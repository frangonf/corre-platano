-- Earlier builds wrote verification markers even when consent lineage was incomplete.
-- Keep the conversation records, but do not trust their pre-upgrade markers.
DELETE FROM coach_verified_messages;
DELETE FROM coach_verified_runs;

-- Pending proposals may have used that history before it was invalidated.
UPDATE coach_proposals SET lineage_verified = 0 WHERE status = 'pending';

-- Older owner copies may have no source IDs, even after upgrading to schema 10.
-- A missing lineage row cannot establish owner authorship for any existing plan.
ALTER TABLE plans ADD COLUMN provenance_known INTEGER NOT NULL
    DEFAULT 0 CHECK (provenance_known IN (0, 1));
