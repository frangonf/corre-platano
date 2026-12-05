-- Existing pending proposals might omit allowed history from their categories.
ALTER TABLE coach_proposals ADD COLUMN lineage_verified INTEGER NOT NULL
    DEFAULT 1 CHECK (lineage_verified IN (0, 1));

UPDATE coach_proposals SET lineage_verified = 0 WHERE status = 'pending';

-- Keep lineage independently of conversation prose. SQL NULL means unclassified.
-- An exact grouped undo stops contributing lineage to the original plan,
-- but owner copies keep their lineage because undo does not change their fields.
CREATE TABLE coach_plan_lineage (
    plan_id TEXT NOT NULL REFERENCES plans(id) ON DELETE CASCADE,
    proposal_id TEXT NOT NULL REFERENCES coach_proposals(id) ON DELETE CASCADE,
    categories_json TEXT,
    inherited INTEGER NOT NULL DEFAULT 0 CHECK (inherited IN (0, 1)),
    PRIMARY KEY (plan_id, proposal_id)
) STRICT;

-- Proposal changes preserve existing target IDs after conversation deletion.
-- For creates, recover the assigned ID from either copy of the apply response.
WITH responses(proposal_id, payload) AS (
    SELECT id, apply_response_json
    FROM coach_proposals WHERE status = 'accepted'
    UNION
    SELECT p.id, i.response_json
    FROM coach_proposals p
    JOIN planner_idempotency i ON i.idempotency_key = p.apply_idempotency_key
    WHERE p.status = 'accepted' AND i.operation = 'applyCoachProposal'
), response_targets(proposal_id, plan_id) AS (
    SELECT r.proposal_id, CASE WHEN item.type = 'object' THEN item.value ->> 'id' END
    FROM responses r,
         json_each(CASE WHEN json_valid(r.payload) THEN r.payload END, '$.plans') item
), targets(proposal_id, plan_id) AS (
    SELECT c.proposal_id, c.plan_id
    FROM coach_proposal_changes c
    JOIN coach_proposals p ON p.id = c.proposal_id
    WHERE p.status = 'accepted' AND c.plan_id IS NOT NULL
    UNION
    SELECT proposal_id, plan_id FROM response_targets
    UNION
    -- If both response copies are gone, acceptance and plan creation used the
    -- same timestamp. Keep all same-second candidates local rather than guess.
    SELECT p.id, plan.id
    FROM coach_proposals p JOIN plans plan ON plan.created_at_utc = p.reviewed_at_utc
    WHERE p.status = 'accepted'
      AND EXISTS (SELECT 1 FROM coach_proposal_changes c WHERE c.proposal_id = p.id AND c.operation = 'create')
      AND NOT EXISTS (SELECT 1 FROM response_targets r WHERE r.proposal_id = p.id AND r.plan_id IS NOT NULL)
)
INSERT INTO coach_plan_lineage (plan_id, proposal_id, categories_json)
SELECT t.plan_id, t.proposal_id, NULL
FROM targets t JOIN plans p ON p.id = t.plan_id;
