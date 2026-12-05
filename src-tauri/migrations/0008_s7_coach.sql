-- S7 grounded BYOK coach: provider-neutral local history.
--
-- Authoritative records for provider configuration/consent, conversations,
-- messages, runs, bounded tool calls, evidence references, and planner
-- proposals. Credentials never live here.

CREATE TABLE coach_config (
    singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
    provider TEXT NOT NULL DEFAULT 'opencode-go' CHECK (provider = 'opencode-go'),
    consent_revision INTEGER NOT NULL DEFAULT 1 CHECK (consent_revision >= 1),
    enabled_categories_json TEXT NOT NULL,
    updated_at_utc INTEGER NOT NULL
) STRICT;

INSERT INTO coach_config(singleton, provider, consent_revision, enabled_categories_json, updated_at_utc)
VALUES(
    1,
    'opencode-go',
    1,
    '["activityFacts","deterministicMetrics","goalsAndSchedule","planningContext"]',
    unixepoch()
);

CREATE TABLE coach_conversations (
    id TEXT PRIMARY KEY,
    title TEXT,
    created_at_utc INTEGER NOT NULL,
    updated_at_utc INTEGER NOT NULL,
    last_message_at_utc INTEGER
) STRICT;

CREATE TABLE coach_runs (
    id TEXT PRIMARY KEY,
    conversation_id TEXT NOT NULL REFERENCES coach_conversations(id) ON DELETE CASCADE,
    provider TEXT NOT NULL,
    model TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('active', 'finished', 'cancelled', 'failed', 'interrupted')),
    consent_revision INTEGER NOT NULL,
    dataset_revision INTEGER NOT NULL,
    calendar_revision INTEGER NOT NULL,
    max_rounds INTEGER NOT NULL,
    max_tool_calls INTEGER NOT NULL,
    max_output_tokens INTEGER NOT NULL,
    rounds INTEGER,
    input_tokens INTEGER,
    output_tokens INTEGER,
    total_tokens INTEGER,
    error_code TEXT,
    error_message TEXT,
    error_retryable INTEGER,
    created_at_utc INTEGER NOT NULL,
    finished_at_utc INTEGER
) STRICT;

CREATE INDEX coach_runs_conversation_idx ON coach_runs(conversation_id, created_at_utc, id);
CREATE INDEX coach_runs_status_idx ON coach_runs(status);

CREATE TABLE coach_messages (
    id TEXT PRIMARY KEY,
    conversation_id TEXT NOT NULL REFERENCES coach_conversations(id) ON DELETE CASCADE,
    run_id TEXT REFERENCES coach_runs(id) ON DELETE SET NULL,
    ordinal INTEGER NOT NULL CHECK (ordinal >= 0),
    role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
    status TEXT NOT NULL CHECK (status IN ('complete', 'cancelled', 'failed', 'interrupted')),
    content TEXT NOT NULL,
    consent_revision INTEGER NOT NULL,
    categories_json TEXT NOT NULL,
    dataset_revision INTEGER NOT NULL,
    calendar_revision INTEGER NOT NULL,
    created_at_utc INTEGER NOT NULL,
    UNIQUE(conversation_id, ordinal)
) STRICT;

CREATE INDEX coach_messages_conversation_idx ON coach_messages(conversation_id, ordinal);

CREATE TABLE coach_tool_calls (
    id TEXT PRIMARY KEY,
    run_id TEXT NOT NULL REFERENCES coach_runs(id) ON DELETE CASCADE,
    conversation_id TEXT NOT NULL REFERENCES coach_conversations(id) ON DELETE CASCADE,
    ordinal INTEGER NOT NULL CHECK (ordinal >= 0),
    name TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('started', 'finished', 'failed')),
    arguments_json TEXT NOT NULL,
    arguments_version INTEGER NOT NULL DEFAULT 1,
    result_json TEXT,
    result_version INTEGER,
    summary TEXT,
    error_code TEXT,
    categories_json TEXT NOT NULL,
    dataset_revision INTEGER NOT NULL,
    calendar_revision INTEGER,
    started_at_utc INTEGER NOT NULL,
    finished_at_utc INTEGER,
    UNIQUE(run_id, ordinal)
) STRICT;

CREATE INDEX coach_tool_calls_run_idx ON coach_tool_calls(run_id, ordinal);
CREATE INDEX coach_tool_calls_conversation_idx ON coach_tool_calls(conversation_id, started_at_utc);

CREATE TABLE coach_evidence (
    id TEXT PRIMARY KEY,
    run_id TEXT NOT NULL REFERENCES coach_runs(id) ON DELETE CASCADE,
    tool_call_id TEXT NOT NULL REFERENCES coach_tool_calls(id) ON DELETE CASCADE,
    reference TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('activity', 'lap', 'goal', 'plan', 'metric', 'note')),
    entity_id TEXT NOT NULL,
    label TEXT NOT NULL,
    value_summary TEXT NOT NULL,
    units TEXT,
    origin TEXT,
    quality TEXT,
    method_version TEXT,
    dataset_revision INTEGER NOT NULL,
    calendar_revision INTEGER,
    categories_json TEXT NOT NULL,
    created_at_utc INTEGER NOT NULL,
    UNIQUE(run_id, reference)
) STRICT;

CREATE INDEX coach_evidence_run_idx ON coach_evidence(run_id, reference);
CREATE INDEX coach_evidence_entity_idx ON coach_evidence(kind, entity_id);

CREATE TABLE coach_proposals (
    id TEXT PRIMARY KEY,
    conversation_id TEXT REFERENCES coach_conversations(id) ON DELETE SET NULL,
    run_id TEXT REFERENCES coach_runs(id) ON DELETE SET NULL,
    status TEXT NOT NULL CHECK (status IN ('pending', 'accepted', 'rejected', 'abandoned', 'undone')),
    rationale TEXT NOT NULL,
    base_calendar_revision INTEGER NOT NULL,
    payload_version INTEGER NOT NULL DEFAULT 1,
    categories_json TEXT NOT NULL,
    dataset_revision INTEGER NOT NULL,
    apply_idempotency_key TEXT,
    apply_calendar_revision INTEGER,
    apply_response_json TEXT,
    undo_idempotency_key TEXT,
    created_at_utc INTEGER NOT NULL,
    reviewed_at_utc INTEGER,
    undone_at_utc INTEGER
) STRICT;

CREATE INDEX coach_proposals_conversation_idx ON coach_proposals(conversation_id, status, created_at_utc, id);
CREATE INDEX coach_proposals_run_idx ON coach_proposals(run_id);

CREATE TABLE coach_proposal_changes (
    id TEXT PRIMARY KEY,
    proposal_id TEXT NOT NULL REFERENCES coach_proposals(id) ON DELETE CASCADE,
    ordinal INTEGER NOT NULL CHECK (ordinal >= 0),
    operation TEXT NOT NULL CHECK (operation IN ('create', 'update', 'move', 'delete')),
    plan_id TEXT,
    expected_row_revision INTEGER,
    before_json TEXT,
    after_json TEXT,
    reason TEXT NOT NULL,
    UNIQUE(proposal_id, ordinal)
) STRICT;

CREATE INDEX coach_proposal_changes_proposal_idx ON coach_proposal_changes(proposal_id, ordinal);

-- Accepted coach proposals must survive ordinary planner-idempotency pruning
-- so their audit link and inverse undo remain available.
DROP TRIGGER prune_planner_idempotency_after_insert;

CREATE TRIGGER prune_planner_idempotency_after_insert
AFTER INSERT ON planner_idempotency
BEGIN
    DELETE FROM planner_idempotency
    WHERE rowid IN (
        SELECT rowid
        FROM planner_idempotency
        WHERE idempotency_key NOT IN (
            SELECT apply_idempotency_key
            FROM coach_proposals
            WHERE apply_idempotency_key IS NOT NULL
        )
        ORDER BY created_at_utc DESC, rowid DESC
        LIMIT -1 OFFSET 200
    );
END;
