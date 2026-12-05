//! Provider-neutral coach persistence.
//!
//! All records here are authoritative local history. Provider wire types and
//! credentials never appear in these tables.

use rusqlite::{OptionalExtension as _, Transaction, params};
use serde::{Deserialize, Serialize};

use super::{
    context::NewMessage,
    contract::{ConsentCategory, ConsentSnapshot, EvidenceRef, MAX_PROPOSAL_CHANGES},
};
use crate::storage::{LibraryStorage, StorageError, now_utc};

const MAX_MESSAGE_CHARS: usize = 512_000;
const MAX_CONVERSATION_TITLE_CHARS: usize = 120;
const MAX_PROPOSAL_REASON_CHARS: usize = 2_000;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CoachConfig {
    pub provider: String,
    pub consent: ConsentSnapshot,
    pub updated_at_utc: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Conversation {
    pub id: String,
    pub title: Option<String>,
    pub created_at_utc: i64,
    pub updated_at_utc: i64,
    pub last_message_at_utc: Option<i64>,
    pub message_count: i64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum MessageRole {
    User,
    Assistant,
}

impl MessageRole {
    fn as_str(self) -> &'static str {
        match self {
            MessageRole::User => "user",
            MessageRole::Assistant => "assistant",
        }
    }

    fn parse(value: &str) -> Result<Self, StorageError> {
        match value {
            "user" => Ok(Self::User),
            "assistant" => Ok(Self::Assistant),
            _ => Err(StorageError::new("unknown coach message role")),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum MessageStatus {
    Complete,
    Cancelled,
    Failed,
    Interrupted,
}

impl MessageStatus {
    pub fn as_str(self) -> &'static str {
        match self {
            MessageStatus::Complete => "complete",
            MessageStatus::Cancelled => "cancelled",
            MessageStatus::Failed => "failed",
            MessageStatus::Interrupted => "interrupted",
        }
    }

    fn parse(value: &str) -> Result<Self, StorageError> {
        match value {
            "complete" => Ok(Self::Complete),
            "cancelled" => Ok(Self::Cancelled),
            "failed" => Ok(Self::Failed),
            "interrupted" => Ok(Self::Interrupted),
            _ => Err(StorageError::new("unknown coach message status")),
        }
    }

    /// Only complete messages may re-enter outbound context.
    pub fn is_replayable(self) -> bool {
        matches!(self, MessageStatus::Complete)
    }
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CoachMessage {
    pub id: String,
    pub conversation_id: String,
    pub run_id: Option<String>,
    pub ordinal: i64,
    pub role: MessageRole,
    pub status: MessageStatus,
    pub content: String,
    pub consent_revision: i64,
    pub categories: Vec<ConsentCategory>,
    pub dataset_revision: i64,
    pub calendar_revision: i64,
    pub created_at_utc: i64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RunLimits {
    pub max_rounds: usize,
    pub max_tool_calls: usize,
    pub max_output_tokens: u64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RunStatus {
    Active,
    Finished,
    Cancelled,
    Failed,
    Interrupted,
}

impl RunStatus {
    fn as_str(self) -> &'static str {
        match self {
            RunStatus::Active => "active",
            RunStatus::Finished => "finished",
            RunStatus::Cancelled => "cancelled",
            RunStatus::Failed => "failed",
            RunStatus::Interrupted => "interrupted",
        }
    }

    fn parse(value: &str) -> Result<Self, StorageError> {
        match value {
            "active" => Ok(Self::Active),
            "finished" => Ok(Self::Finished),
            "cancelled" => Ok(Self::Cancelled),
            "failed" => Ok(Self::Failed),
            "interrupted" => Ok(Self::Interrupted),
            _ => Err(StorageError::new("unknown coach run status")),
        }
    }

    pub fn is_terminal(self) -> bool {
        !matches!(self, RunStatus::Active)
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct RunRecord {
    pub id: String,
    pub conversation_id: String,
    pub provider: String,
    pub model: String,
    pub status: RunStatus,
    pub consent_revision: i64,
    pub dataset_revision: i64,
    pub calendar_revision: i64,
    pub limits: RunLimits,
    pub rounds: Option<usize>,
    pub usage: super::contract::CoachUsage,
    pub error: Option<super::contract::CoachError>,
    pub created_at_utc: i64,
    pub finished_at_utc: Option<i64>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct NewCoachRun {
    pub id: String,
    pub conversation_id: String,
    pub provider: String,
    pub model: String,
    pub consent_revision: i64,
    pub dataset_revision: i64,
    pub calendar_revision: i64,
    pub limits: RunLimits,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ToolCallRecord {
    pub id: String,
    pub run_id: String,
    pub conversation_id: String,
    pub ordinal: i64,
    pub name: String,
    pub status: String,
    pub arguments_json: String,
    pub arguments_version: i64,
    pub result_json: Option<String>,
    pub result_version: Option<i64>,
    pub summary: Option<String>,
    pub error_code: Option<String>,
    pub categories: Vec<ConsentCategory>,
    pub dataset_revision: i64,
    pub calendar_revision: Option<i64>,
    pub started_at_utc: i64,
    pub finished_at_utc: Option<i64>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum ProposalStatus {
    Pending,
    Accepted,
    Rejected,
    Abandoned,
    Undone,
}

impl ProposalStatus {
    pub fn as_str(self) -> &'static str {
        match self {
            ProposalStatus::Pending => "pending",
            ProposalStatus::Accepted => "accepted",
            ProposalStatus::Rejected => "rejected",
            ProposalStatus::Abandoned => "abandoned",
            ProposalStatus::Undone => "undone",
        }
    }

    fn parse(value: &str) -> Result<Self, StorageError> {
        match value {
            "pending" => Ok(Self::Pending),
            "accepted" => Ok(Self::Accepted),
            "rejected" => Ok(Self::Rejected),
            "abandoned" => Ok(Self::Abandoned),
            "undone" => Ok(Self::Undone),
            _ => Err(StorageError::new("unknown coach proposal status")),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ProposalChangeOperation {
    Create,
    Update,
    Move,
    Delete,
}

impl ProposalChangeOperation {
    pub fn as_str(self) -> &'static str {
        match self {
            ProposalChangeOperation::Create => "create",
            ProposalChangeOperation::Update => "update",
            ProposalChangeOperation::Move => "move",
            ProposalChangeOperation::Delete => "delete",
        }
    }

    fn parse(value: &str) -> Result<Self, StorageError> {
        match value {
            "create" => Ok(Self::Create),
            "update" => Ok(Self::Update),
            "move" => Ok(Self::Move),
            "delete" => Ok(Self::Delete),
            _ => Err(StorageError::new("unknown coach proposal change operation")),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProposalChange {
    pub id: String,
    pub operation: ProposalChangeOperation,
    pub plan_id: Option<String>,
    pub expected_row_revision: Option<i64>,
    pub before_json: Option<String>,
    pub after_json: Option<String>,
    pub reason: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProposalRecord {
    pub id: String,
    pub conversation_id: Option<String>,
    pub run_id: Option<String>,
    pub status: ProposalStatus,
    pub rationale: String,
    pub base_calendar_revision: i64,
    pub categories: Vec<ConsentCategory>,
    pub dataset_revision: i64,
    pub apply_idempotency_key: Option<String>,
    pub apply_calendar_revision: Option<i64>,
    pub apply_response_json: Option<String>,
    pub undo_idempotency_key: Option<String>,
    pub created_at_utc: i64,
    pub reviewed_at_utc: Option<i64>,
    pub undone_at_utc: Option<i64>,
    pub changes: Vec<ProposalChange>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct NewProposalChange {
    pub operation: ProposalChangeOperation,
    pub plan_id: Option<String>,
    pub expected_row_revision: Option<i64>,
    pub before_json: Option<String>,
    pub after_json: Option<String>,
    pub reason: String,
}

#[derive(Debug, Clone, PartialEq)]
pub struct NewProposal {
    pub conversation_id: String,
    pub run_id: String,
    pub rationale: String,
    pub base_calendar_revision: i64,
    pub categories: Vec<ConsentCategory>,
    pub dataset_revision: i64,
    pub changes: Vec<NewProposalChange>,
}

fn random_id(transaction: &Transaction<'_>) -> Result<String, StorageError> {
    transaction
        .query_row("SELECT lower(hex(randomblob(16)))", [], |row| row.get(0))
        .map_err(StorageError::from)
}

fn categories_to_json(categories: &[ConsentCategory]) -> Result<String, StorageError> {
    serde_json::to_string(categories).map_err(|error| StorageError::new(error.to_string()))
}

pub(crate) fn has_active_coach_run(
    connection: &rusqlite::Connection,
) -> Result<bool, StorageError> {
    Ok(connection.query_row(
        "SELECT EXISTS(SELECT 1 FROM coach_runs WHERE status = 'active')",
        [],
        |row| row.get(0),
    )?)
}

fn categories_from_json(value: &str) -> Result<Vec<ConsentCategory>, StorageError> {
    serde_json::from_str(value).map_err(|error| StorageError::new(error.to_string()))
}

fn clean_title(title: Option<&str>) -> Result<Option<String>, StorageError> {
    let Some(title) = title.map(str::trim).filter(|value| !value.is_empty()) else {
        return Ok(None);
    };
    if title.chars().count() > MAX_CONVERSATION_TITLE_CHARS {
        return Err(StorageError::new("conversation title is too long"));
    }
    Ok(Some(title.to_owned()))
}

fn message_from_row(row: &rusqlite::Row<'_>) -> Result<CoachMessage, rusqlite::Error> {
    let role: String = row.get(4)?;
    let status: String = row.get(5)?;
    let categories: String = row.get(8)?;
    Ok(CoachMessage {
        id: row.get(0)?,
        conversation_id: row.get(1)?,
        run_id: row.get(2)?,
        ordinal: row.get(3)?,
        role: MessageRole::parse(&role).map_err(|error| {
            rusqlite::Error::FromSqlConversionFailure(
                role.len(),
                rusqlite::types::Type::Text,
                Box::new(error),
            )
        })?,
        status: MessageStatus::parse(&status).map_err(|error| {
            rusqlite::Error::FromSqlConversionFailure(
                status.len(),
                rusqlite::types::Type::Text,
                Box::new(error),
            )
        })?,
        content: row.get(7)?,
        consent_revision: row.get(6)?,
        categories: categories_from_json(&categories).map_err(|error| {
            rusqlite::Error::FromSqlConversionFailure(
                categories.len(),
                rusqlite::types::Type::Text,
                Box::new(error),
            )
        })?,
        dataset_revision: row.get(9)?,
        calendar_revision: row.get(10)?,
        created_at_utc: row.get(11)?,
    })
}

fn run_from_row(row: &rusqlite::Row<'_>) -> Result<RunRecord, rusqlite::Error> {
    let status: String = row.get(3)?;
    let error_code: Option<String> = row.get(10)?;
    let error_message: Option<String> = row.get(11)?;
    let error_retryable: Option<i64> = row.get(12)?;
    Ok(RunRecord {
        id: row.get(0)?,
        conversation_id: row.get(1)?,
        provider: row.get(2)?,
        status: RunStatus::parse(&status).map_err(|error| {
            rusqlite::Error::FromSqlConversionFailure(
                status.len(),
                rusqlite::types::Type::Text,
                Box::new(error),
            )
        })?,
        model: row.get(4)?,
        consent_revision: row.get(5)?,
        dataset_revision: row.get(6)?,
        calendar_revision: row.get(7)?,
        limits: RunLimits {
            max_rounds: row.get::<_, i64>(8)? as usize,
            max_tool_calls: row.get::<_, i64>(9)? as usize,
            max_output_tokens: row.get::<_, i64>(13)? as u64,
        },
        rounds: row.get::<_, Option<i64>>(14)?.map(|value| value as usize),
        usage: super::contract::CoachUsage {
            input_tokens: row.get::<_, Option<i64>>(15)?.map(|value| value as u64),
            output_tokens: row.get::<_, Option<i64>>(16)?.map(|value| value as u64),
            total_tokens: row.get::<_, Option<i64>>(17)?.map(|value| value as u64),
        },
        error: error_code.map(|code| super::contract::CoachError {
            code: serde_json::from_value(serde_json::Value::String(code.clone()))
                .unwrap_or(super::contract::CoachErrorCode::ProviderProtocol),
            message: error_message.unwrap_or_default(),
            retryable: error_retryable.unwrap_or(0) != 0,
        }),
        created_at_utc: row.get(18)?,
        finished_at_utc: row.get(19)?,
    })
}

const RUN_COLUMNS: &str = "id, conversation_id, provider, status, model, consent_revision, \
     dataset_revision, calendar_revision, max_rounds, max_tool_calls, error_code, error_message, \
     error_retryable, max_output_tokens, rounds, input_tokens, output_tokens, total_tokens, \
     created_at_utc, finished_at_utc";

fn proposal_from_row(row: &rusqlite::Row<'_>) -> Result<ProposalRecord, rusqlite::Error> {
    let status: String = row.get(3)?;
    let categories: String = row.get(7)?;
    Ok(ProposalRecord {
        id: row.get(0)?,
        conversation_id: row.get(1)?,
        run_id: row.get(2)?,
        status: ProposalStatus::parse(&status).map_err(|error| {
            rusqlite::Error::FromSqlConversionFailure(
                status.len(),
                rusqlite::types::Type::Text,
                Box::new(error),
            )
        })?,
        rationale: row.get(4)?,
        base_calendar_revision: row.get(5)?,
        categories: categories_from_json(&categories).map_err(|error| {
            rusqlite::Error::FromSqlConversionFailure(
                categories.len(),
                rusqlite::types::Type::Text,
                Box::new(error),
            )
        })?,
        dataset_revision: row.get(6)?,
        apply_idempotency_key: row.get(8)?,
        apply_calendar_revision: row.get(9)?,
        apply_response_json: row.get(10)?,
        undo_idempotency_key: row.get(11)?,
        created_at_utc: row.get(12)?,
        reviewed_at_utc: row.get(13)?,
        undone_at_utc: row.get(14)?,
        changes: Vec::new(),
    })
}

const PROPOSAL_COLUMNS: &str = "id, conversation_id, run_id, status, rationale, \
     base_calendar_revision, dataset_revision, categories_json, apply_idempotency_key, \
     apply_calendar_revision, apply_response_json, undo_idempotency_key, created_at_utc, \
     reviewed_at_utc, undone_at_utc";

fn load_proposal_changes(
    connection: &rusqlite::Connection,
    proposal_id: &str,
) -> Result<Vec<ProposalChange>, StorageError> {
    let mut statement = connection.prepare(
        "SELECT id, operation, plan_id, expected_row_revision, before_json, after_json, reason
         FROM coach_proposal_changes WHERE proposal_id = ?1 ORDER BY ordinal",
    )?;
    let rows = statement
        .query_map([proposal_id], |row| {
            let operation: String = row.get(1)?;
            Ok((
                row.get::<_, String>(0)?,
                operation,
                row.get::<_, Option<String>>(2)?,
                row.get::<_, Option<i64>>(3)?,
                row.get::<_, Option<String>>(4)?,
                row.get::<_, Option<String>>(5)?,
                row.get::<_, String>(6)?,
            ))
        })?
        .collect::<Result<Vec<_>, _>>()?;
    rows.into_iter()
        .map(
            |(id, operation, plan_id, expected_row_revision, before_json, after_json, reason)| {
                Ok(ProposalChange {
                    id,
                    operation: ProposalChangeOperation::parse(&operation)?,
                    plan_id,
                    expected_row_revision,
                    before_json,
                    after_json,
                    reason,
                })
            },
        )
        .collect()
}

impl LibraryStorage {
    pub fn coach_config(&self) -> Result<CoachConfig, StorageError> {
        let connection = self.connection()?;
        let (provider, consent_revision, enabled_categories, updated_at_utc): (
            String,
            i64,
            String,
            i64,
        ) = connection.query_row(
            "SELECT provider, consent_revision, enabled_categories_json, updated_at_utc
             FROM coach_config WHERE singleton = 1",
            [],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
        )?;
        Ok(CoachConfig {
            provider,
            consent: ConsentSnapshot {
                revision: consent_revision,
                enabled: categories_from_json(&enabled_categories)?,
            },
            updated_at_utc,
        })
    }

    pub fn update_coach_consent(
        &self,
        enabled: &[ConsentCategory],
        expected_revision: i64,
    ) -> Result<CoachConfig, StorageError> {
        let consent = ConsentSnapshot::normalized(expected_revision + 1, enabled)
            .map_err(StorageError::new)?;
        let enabled_json = categories_to_json(&consent.enabled)?;
        let _guard = self.mutation_guard()?;
        let connection = self.connection()?;
        if has_active_coach_run(&connection)? {
            return Err(StorageError::new(
                "stop or finish the active coach request before changing consent",
            ));
        }
        let changed = connection.execute(
            "UPDATE coach_config
             SET consent_revision = ?1, enabled_categories_json = ?2, updated_at_utc = ?3
             WHERE singleton = 1 AND consent_revision = ?4",
            params![consent.revision, enabled_json, now_utc(), expected_revision],
        )?;
        if changed == 0 {
            return Err(StorageError::new(
                "coach consent changed since it was loaded",
            ));
        }
        drop(connection);
        self.coach_config()
    }

    pub fn create_coach_conversation(
        &self,
        title: Option<&str>,
    ) -> Result<Conversation, StorageError> {
        let title = clean_title(title)?;
        let _guard = self.mutation_guard()?;
        let mut connection = self.connection()?;
        let transaction =
            connection.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        let id = random_id(&transaction)?;
        let now = now_utc();
        transaction.execute(
            "INSERT INTO coach_conversations(id, title, created_at_utc, updated_at_utc)
             VALUES(?1, ?2, ?3, ?3)",
            params![id, title, now],
        )?;
        transaction.commit()?;
        Ok(Conversation {
            id,
            title,
            created_at_utc: now,
            updated_at_utc: now,
            last_message_at_utc: None,
            message_count: 0,
        })
    }

    pub fn list_coach_conversations(&self) -> Result<Vec<Conversation>, StorageError> {
        let connection = self.connection()?;
        let mut statement = connection.prepare(
            "SELECT c.id, c.title, c.created_at_utc, c.updated_at_utc, c.last_message_at_utc,
                    (SELECT COUNT(*) FROM coach_messages m WHERE m.conversation_id = c.id)
             FROM coach_conversations c
             ORDER BY COALESCE(c.last_message_at_utc, c.updated_at_utc) DESC, c.id DESC",
        )?;
        let rows = statement
            .query_map([], |row| {
                Ok(Conversation {
                    id: row.get(0)?,
                    title: row.get(1)?,
                    created_at_utc: row.get(2)?,
                    updated_at_utc: row.get(3)?,
                    last_message_at_utc: row.get(4)?,
                    message_count: row.get(5)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(rows)
    }

    pub fn coach_conversation(&self, id: &str) -> Result<Conversation, StorageError> {
        let connection = self.connection()?;
        connection
            .query_row(
                "SELECT c.id, c.title, c.created_at_utc, c.updated_at_utc, c.last_message_at_utc,
                        (SELECT COUNT(*) FROM coach_messages m WHERE m.conversation_id = c.id)
                 FROM coach_conversations c WHERE c.id = ?1",
                [id],
                |row| {
                    Ok(Conversation {
                        id: row.get(0)?,
                        title: row.get(1)?,
                        created_at_utc: row.get(2)?,
                        updated_at_utc: row.get(3)?,
                        last_message_at_utc: row.get(4)?,
                        message_count: row.get(5)?,
                    })
                },
            )
            .optional()?
            .ok_or_else(|| StorageError::new("coach conversation was not found"))
    }

    pub fn rename_coach_conversation(
        &self,
        id: &str,
        title: Option<&str>,
    ) -> Result<Conversation, StorageError> {
        let title = clean_title(title)?;
        let _guard = self.mutation_guard()?;
        let connection = self.connection()?;
        let changed = connection.execute(
            "UPDATE coach_conversations SET title = ?1, updated_at_utc = ?2 WHERE id = ?3",
            params![title, now_utc(), id],
        )?;
        if changed == 0 {
            return Err(StorageError::new("coach conversation was not found"));
        }
        drop(connection);
        self.coach_conversation(id)
    }

    pub fn delete_coach_conversation(&self, id: &str) -> Result<(), StorageError> {
        let _guard = self.mutation_guard()?;
        let mut connection = self.connection()?;
        let transaction =
            connection.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        let active: bool = transaction.query_row(
            "SELECT EXISTS(SELECT 1 FROM coach_runs WHERE conversation_id = ?1 AND status = 'active')",
            [id],
            |row| row.get(0),
        )?;
        if active {
            return Err(StorageError::new(
                "stop or finish the active coach request before deleting this conversation",
            ));
        }
        // Non-accepted proposals and their changes are removed with the prose.
        transaction.execute(
            "DELETE FROM coach_proposals
             WHERE conversation_id = ?1 AND status NOT IN ('accepted', 'undone')",
            [id],
        )?;
        // Accepted proposals keep identities and revision outcomes, but prose
        // and serialized plan payloads are removed with the conversation.
        transaction.execute(
            "UPDATE coach_proposal_changes
             SET before_json = NULL, after_json = NULL, reason = ''
             WHERE proposal_id IN (
                 SELECT id FROM coach_proposals
                 WHERE conversation_id = ?1 AND status IN ('accepted', 'undone')
             )",
            [id],
        )?;
        transaction.execute(
            "UPDATE coach_proposals
             SET conversation_id = NULL, rationale = '', categories_json = '[]',
                 apply_response_json = NULL
             WHERE conversation_id = ?1",
            [id],
        )?;
        let deleted = transaction.execute("DELETE FROM coach_conversations WHERE id = ?1", [id])?;
        if deleted == 0 {
            return Err(StorageError::new("coach conversation was not found"));
        }
        transaction.commit()?;
        Ok(())
    }

    pub fn append_coach_message(&self, message: &NewMessage) -> Result<CoachMessage, StorageError> {
        let _guard = self.mutation_guard()?;
        let mut connection = self.connection()?;
        let transaction =
            connection.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        let inserted = Self::insert_coach_message(&transaction, message)?;
        transaction.commit()?;
        Ok(inserted)
    }

    fn insert_coach_message(
        transaction: &rusqlite::Transaction<'_>,
        message: &NewMessage,
    ) -> Result<CoachMessage, StorageError> {
        if message.content.trim().is_empty() {
            return Err(StorageError::new("coach message cannot be empty"));
        }
        if message.content.chars().count() > MAX_MESSAGE_CHARS {
            return Err(StorageError::new("coach message is too long"));
        }
        let categories_json = categories_to_json(&message.categories)?;
        let exists: bool = transaction.query_row(
            "SELECT EXISTS(SELECT 1 FROM coach_conversations WHERE id = ?1)",
            [&message.conversation_id],
            |row| row.get(0),
        )?;
        if !exists {
            return Err(StorageError::new("coach conversation was not found"));
        }
        let ordinal: i64 = transaction.query_row(
            "SELECT COALESCE(MAX(ordinal) + 1, 0) FROM coach_messages WHERE conversation_id = ?1",
            [&message.conversation_id],
            |row| row.get(0),
        )?;
        let id = random_id(transaction)?;
        let now = now_utc();
        transaction.execute(
            "INSERT INTO coach_messages(
                id, conversation_id, run_id, ordinal, role, status, content, consent_revision,
                categories_json, dataset_revision, calendar_revision, created_at_utc
             ) VALUES(?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)",
            params![
                id,
                message.conversation_id,
                message.run_id,
                ordinal,
                message.role.as_str(),
                message.status.as_str(),
                message.content,
                message.consent_revision,
                categories_json,
                message.dataset_revision,
                message.calendar_revision,
                now,
            ],
        )?;
        if message.role == MessageRole::Assistant {
            transaction.execute(
                "INSERT INTO coach_verified_messages (id)
                 SELECT ?1 WHERE ?2 IS NULL OR EXISTS (
                     SELECT 1 FROM coach_verified_runs WHERE id = ?2
                 )",
                params![id, message.run_id],
            )?;
        }
        let auto_title = (ordinal == 0 && message.role == MessageRole::User).then(|| {
            message
                .content
                .split_whitespace()
                .collect::<Vec<_>>()
                .join(" ")
                .chars()
                .take(MAX_CONVERSATION_TITLE_CHARS)
                .collect::<String>()
        });
        transaction.execute(
            "UPDATE coach_conversations
             SET last_message_at_utc = ?1, updated_at_utc = ?1,
                 title = COALESCE(title, ?3)
             WHERE id = ?2",
            params![now, message.conversation_id, auto_title],
        )?;
        Ok(CoachMessage {
            id,
            conversation_id: message.conversation_id.clone(),
            run_id: message.run_id.clone(),
            ordinal,
            role: message.role,
            status: message.status,
            content: message.content.clone(),
            consent_revision: message.consent_revision,
            categories: message.categories.clone(),
            dataset_revision: message.dataset_revision,
            calendar_revision: message.calendar_revision,
            created_at_utc: now,
        })
    }

    pub fn list_coach_messages(
        &self,
        conversation_id: &str,
    ) -> Result<Vec<CoachMessage>, StorageError> {
        let connection = self.connection()?;
        let mut statement = connection.prepare(
            "SELECT id, conversation_id, run_id, ordinal, role, status, consent_revision,
                    content, categories_json, dataset_revision, calendar_revision, created_at_utc
             FROM coach_messages WHERE conversation_id = ?1 ORDER BY ordinal",
        )?;
        let rows = statement
            .query_map([conversation_id], message_from_row)?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(rows)
    }

    /// Most recent complete, replayable messages first, oldest-last, so callers
    /// can window them without loading an unbounded conversation.
    pub fn list_replayable_coach_messages(
        &self,
        conversation_id: &str,
        limit: usize,
    ) -> Result<Vec<CoachMessage>, StorageError> {
        let connection = self.connection()?;
        let mut statement = connection.prepare(
            "SELECT id, conversation_id, run_id, ordinal, role, status, consent_revision,
                    content, categories_json, dataset_revision, calendar_revision, created_at_utc
             FROM coach_messages AS message
             WHERE conversation_id = ?1 AND status = 'complete'
               AND (role != 'assistant' OR (
                    EXISTS (SELECT 1 FROM coach_verified_messages WHERE id = message.id)
                    AND (message.run_id IS NULL OR EXISTS (SELECT 1 FROM coach_verified_runs WHERE id = message.run_id))
               ))
             ORDER BY ordinal DESC LIMIT ?2",
        )?;
        statement
            .query_map(params![conversation_id, limit as i64], message_from_row)?
            .collect::<Result<Vec<_>, _>>()
            .map_err(StorageError::from)
    }

    pub fn coach_run(&self, id: &str) -> Result<RunRecord, StorageError> {
        let connection = self.connection()?;
        connection
            .query_row(
                &format!("SELECT {RUN_COLUMNS} FROM coach_runs WHERE id = ?1"),
                [id],
                run_from_row,
            )
            .optional()?
            .ok_or_else(|| StorageError::new("coach run was not found"))
    }

    pub fn begin_coach_run(&self, run: &NewCoachRun) -> Result<RunRecord, StorageError> {
        let _guard = self.mutation_guard()?;
        self.begin_coach_run_inner(run, None)
    }

    /// The caller holds this workspace's mutation guard from before reading the run context.
    pub(crate) fn begin_coach_run_with_prompt(
        &self,
        _guard: &std::sync::MutexGuard<'_, ()>,
        run: &NewCoachRun,
        prompt: &str,
    ) -> Result<RunRecord, StorageError> {
        self.begin_coach_run_inner(run, Some(prompt))
    }

    fn begin_coach_run_inner(
        &self,
        run: &NewCoachRun,
        prompt: Option<&str>,
    ) -> Result<RunRecord, StorageError> {
        let mut connection = self.connection()?;
        let transaction =
            connection.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        let exists: bool = transaction.query_row(
            "SELECT EXISTS(SELECT 1 FROM coach_conversations WHERE id = ?1)",
            [&run.conversation_id],
            |row| row.get(0),
        )?;
        if !exists {
            return Err(StorageError::new("coach conversation was not found"));
        }
        if has_active_coach_run(&transaction)? {
            return Err(StorageError::new("another coach request is already active"));
        }
        let consent_revision: i64 = transaction.query_row(
            "SELECT consent_revision FROM coach_config WHERE singleton = 1",
            [],
            |row| row.get(0),
        )?;
        if consent_revision != run.consent_revision {
            return Err(StorageError::new(
                "coach consent changed before the request started; retry with current consent",
            ));
        }
        let now = now_utc();
        transaction.execute(
            "INSERT INTO coach_runs(
                id, conversation_id, provider, model, status, consent_revision, dataset_revision,
                calendar_revision, max_rounds, max_tool_calls, max_output_tokens, created_at_utc
             ) VALUES(?1, ?2, ?3, ?4, 'active', ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
            params![
                run.id,
                run.conversation_id,
                run.provider,
                run.model,
                run.consent_revision,
                run.dataset_revision,
                run.calendar_revision,
                run.limits.max_rounds as i64,
                run.limits.max_tool_calls as i64,
                run.limits.max_output_tokens as i64,
                now,
            ],
        )?;
        transaction.execute(
            "INSERT INTO coach_verified_runs (id) VALUES (?1)",
            [&run.id],
        )?;
        if let Some(prompt) = prompt {
            Self::insert_coach_message(
                &transaction,
                &NewMessage {
                    conversation_id: run.conversation_id.clone(),
                    run_id: None,
                    role: MessageRole::User,
                    status: MessageStatus::Complete,
                    content: prompt.to_owned(),
                    consent_revision: run.consent_revision,
                    categories: Vec::new(),
                    dataset_revision: run.dataset_revision,
                    calendar_revision: run.calendar_revision,
                },
            )?;
        }
        transaction.commit()?;
        drop(connection);
        self.coach_run(&run.id)
    }

    /// Terminal transition. Late duplicates return the stored terminal row.
    pub fn finish_coach_run(
        &self,
        run_id: &str,
        status: RunStatus,
        rounds: Option<usize>,
        usage: super::contract::CoachUsage,
        error: Option<&super::contract::CoachError>,
    ) -> Result<RunRecord, StorageError> {
        if status == RunStatus::Active {
            return Err(StorageError::new(
                "coach run finish requires a terminal status",
            ));
        }
        let _guard = self.mutation_guard()?;
        let connection = self.connection()?;
        let current = self.coach_run(run_id)?;
        if current.status.is_terminal() {
            return Ok(current);
        }
        let now = now_utc();
        connection.execute(
            "UPDATE coach_runs
             SET status = ?1, rounds = ?2, input_tokens = ?3, output_tokens = ?4, total_tokens = ?5,
                 error_code = ?6, error_message = ?7, error_retryable = ?8, finished_at_utc = ?9
             WHERE id = ?10 AND status = 'active'",
            params![
                status.as_str(),
                rounds.map(|value| value as i64),
                usage.input_tokens.map(|value| value as i64),
                usage.output_tokens.map(|value| value as i64),
                usage.total_tokens.map(|value| value as i64),
                error.map(|error| serde_json::to_value(error.code)
                    .ok()
                    .and_then(|value| value.as_str().map(str::to_owned))
                    .unwrap_or_default()),
                error.map(|error| error.message.clone()),
                error.map(|error| i64::from(error.retryable)),
                now,
                run_id,
            ],
        )?;
        drop(connection);
        self.coach_run(run_id)
    }

    /// Startup recovery: any run left active is interrupted and never retried.
    pub fn interrupt_active_coach_runs(&self) -> Result<usize, StorageError> {
        let _guard = self.mutation_guard()?;
        let mut connection = self.connection()?;
        let transaction =
            connection.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        let now = now_utc();
        transaction.execute(
            "UPDATE coach_proposals
             SET status = 'abandoned', reviewed_at_utc = ?1
             WHERE status = 'pending' AND run_id IN (
                 SELECT id FROM coach_runs WHERE status = 'active'
             )",
            [now],
        )?;
        let changed = transaction.execute(
            "UPDATE coach_runs
             SET status = 'interrupted', finished_at_utc = ?1
             WHERE status = 'active'",
            [now],
        )?;
        transaction.commit()?;
        Ok(changed)
    }

    pub fn start_coach_tool_call(
        &self,
        run_id: &str,
        name: &str,
        arguments_json: &str,
        categories: &[ConsentCategory],
        dataset_revision: i64,
        calendar_revision: Option<i64>,
    ) -> Result<ToolCallRecord, StorageError> {
        if arguments_json.len() > super::contract::COACH_MAX_TOOL_RESULT_BYTES {
            return Err(StorageError::new("coach tool arguments exceed the limit"));
        }
        let categories_json = categories_to_json(categories)?;
        let _guard = self.mutation_guard()?;
        let mut connection = self.connection()?;
        let transaction =
            connection.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        let conversation_id: String = transaction
            .query_row(
                "SELECT conversation_id FROM coach_runs WHERE id = ?1",
                [run_id],
                |row| row.get(0),
            )
            .optional()?
            .ok_or_else(|| StorageError::new("coach run was not found"))?;
        let ordinal: i64 = transaction.query_row(
            "SELECT COALESCE(MAX(ordinal) + 1, 0) FROM coach_tool_calls WHERE run_id = ?1",
            [run_id],
            |row| row.get(0),
        )?;
        let id = random_id(&transaction)?;
        let now = now_utc();
        transaction.execute(
            "INSERT INTO coach_tool_calls(
                id, run_id, conversation_id, ordinal, name, status, arguments_json, arguments_version,
                categories_json, dataset_revision, calendar_revision, started_at_utc
             ) VALUES(?1, ?2, ?3, ?4, ?5, 'started', ?6, 1, ?7, ?8, ?9, ?10)",
            params![
                id,
                run_id,
                conversation_id,
                ordinal,
                name,
                arguments_json,
                categories_json,
                dataset_revision,
                calendar_revision,
                now,
            ],
        )?;
        transaction.commit()?;
        drop(connection);
        self.coach_tool_call(&id)
    }

    fn coach_tool_call(&self, id: &str) -> Result<ToolCallRecord, StorageError> {
        let connection = self.connection()?;
        connection
            .query_row(
                "SELECT id, run_id, conversation_id, ordinal, name, status, arguments_json,
                        arguments_version, result_json, result_version, summary, error_code,
                        categories_json, dataset_revision, calendar_revision, started_at_utc,
                        finished_at_utc
                 FROM coach_tool_calls WHERE id = ?1",
                [id],
                tool_call_from_row,
            )
            .optional()?
            .ok_or_else(|| StorageError::new("coach tool call was not found"))
    }

    pub fn list_coach_tool_calls(&self, run_id: &str) -> Result<Vec<ToolCallRecord>, StorageError> {
        let connection = self.connection()?;
        let mut statement = connection.prepare(
            "SELECT id, run_id, conversation_id, ordinal, name, status, arguments_json,
                    arguments_version, result_json, result_version, summary, error_code,
                    categories_json, dataset_revision, calendar_revision, started_at_utc,
                    finished_at_utc
             FROM coach_tool_calls WHERE run_id = ?1 ORDER BY ordinal",
        )?;
        statement
            .query_map([run_id], tool_call_from_row)?
            .collect::<Result<Vec<_>, _>>()
            .map_err(StorageError::from)
    }

    pub(crate) fn finish_coach_tool_call_with_categories(
        &self,
        id: &str,
        result_json: &str,
        summary: &str,
        categories: &[ConsentCategory],
    ) -> Result<ToolCallRecord, StorageError> {
        if result_json.len() > super::contract::COACH_MAX_TOOL_RESULT_BYTES {
            return Err(StorageError::new(
                "coach tool result exceeds the serialized limit",
            ));
        }
        let _guard = self.mutation_guard()?;
        let connection = self.connection()?;
        let changed = connection.execute(
            "UPDATE coach_tool_calls
             SET status = 'finished', result_json = ?1, result_version = 1, summary = ?2,
                 finished_at_utc = ?3, categories_json = ?4
             WHERE id = ?5 AND status = 'started'",
            params![
                result_json,
                summary,
                now_utc(),
                categories_to_json(categories)?,
                id
            ],
        )?;
        if changed == 0 {
            return Err(StorageError::new(
                "coach tool call is not waiting for a result",
            ));
        }
        drop(connection);
        self.coach_tool_call(id)
    }

    pub fn fail_coach_tool_call(
        &self,
        id: &str,
        error_code: super::contract::CoachErrorCode,
        message: &str,
    ) -> Result<ToolCallRecord, StorageError> {
        let _guard = self.mutation_guard()?;
        let connection = self.connection()?;
        let code = serde_json::to_value(error_code)
            .ok()
            .and_then(|value| value.as_str().map(str::to_owned))
            .unwrap_or_default();
        let changed = connection.execute(
            "UPDATE coach_tool_calls
             SET status = 'failed', error_code = ?1, summary = ?2, finished_at_utc = ?3
             WHERE id = ?4 AND status = 'started'",
            params![code, message, now_utc(), id],
        )?;
        if changed == 0 {
            return Err(StorageError::new(
                "coach tool call is not waiting for a result",
            ));
        }
        drop(connection);
        self.coach_tool_call(id)
    }

    pub fn insert_coach_evidence(
        &self,
        run_id: &str,
        tool_call_id: &str,
        references: &[EvidenceRef],
        categories: &[ConsentCategory],
    ) -> Result<(), StorageError> {
        if references.is_empty() {
            return Ok(());
        }
        let categories_json = categories_to_json(categories)?;
        let _guard = self.mutation_guard()?;
        let mut connection = self.connection()?;
        let transaction =
            connection.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        let now = now_utc();
        let mut statement = transaction.prepare(
            "INSERT INTO coach_evidence(
                id, run_id, tool_call_id, reference, kind, entity_id, label, value_summary,
                units, origin, quality, method_version, dataset_revision, calendar_revision,
                categories_json, created_at_utc
             ) VALUES(?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16)",
        )?;
        for reference in references {
            let id: String =
                transaction.query_row("SELECT lower(hex(randomblob(16)))", [], |row| row.get(0))?;
            let kind = serde_json::to_value(reference.kind)
                .ok()
                .and_then(|value| value.as_str().map(str::to_owned))
                .unwrap_or_else(|| "activity".to_owned());
            statement.execute(params![
                id,
                run_id,
                tool_call_id,
                reference.reference,
                kind,
                reference.entity_id,
                reference.label,
                reference.value_summary,
                reference.units,
                reference.origin,
                reference.quality,
                reference.method_version,
                reference.dataset_revision,
                reference.calendar_revision,
                categories_json,
                now,
            ])?;
        }
        drop(statement);
        transaction.commit()?;
        Ok(())
    }

    pub fn list_coach_evidence(&self, run_id: &str) -> Result<Vec<EvidenceRef>, StorageError> {
        let connection = self.connection()?;
        let mut statement = connection.prepare(
            "SELECT reference, kind, entity_id, label, value_summary, units, origin, quality,
                    method_version, dataset_revision, calendar_revision
             FROM coach_evidence WHERE run_id = ?1 ORDER BY reference",
        )?;
        let rows = statement
            .query_map([run_id], |row| {
                let kind: String = row.get(1)?;
                Ok((
                    row.get::<_, String>(0)?,
                    kind,
                    row.get::<_, String>(2)?,
                    row.get::<_, String>(3)?,
                    row.get::<_, String>(4)?,
                    row.get::<_, Option<String>>(5)?,
                    row.get::<_, Option<String>>(6)?,
                    row.get::<_, Option<String>>(7)?,
                    row.get::<_, Option<String>>(8)?,
                    row.get::<_, i64>(9)?,
                    row.get::<_, Option<i64>>(10)?,
                ))
            })?
            .collect::<Result<Vec<_>, _>>()?;
        rows.into_iter()
            .map(
                |(
                    reference,
                    kind,
                    entity_id,
                    label,
                    value_summary,
                    units,
                    origin,
                    quality,
                    method_version,
                    dataset_revision,
                    calendar_revision,
                )| {
                    Ok(EvidenceRef {
                        reference,
                        kind: serde_json::from_value(serde_json::Value::String(kind))
                            .map_err(|_| StorageError::new("unknown evidence kind"))?,
                        entity_id,
                        label,
                        value_summary,
                        units,
                        origin,
                        quality,
                        method_version,
                        dataset_revision,
                        calendar_revision,
                    })
                },
            )
            .collect()
    }

    pub fn insert_coach_proposal(
        &self,
        proposal: &NewProposal,
    ) -> Result<ProposalRecord, StorageError> {
        let rationale = proposal.rationale.trim();
        if rationale.is_empty() {
            return Err(StorageError::new("coach proposal requires a rationale"));
        }
        if proposal.changes.is_empty() || proposal.changes.len() > MAX_PROPOSAL_CHANGES {
            return Err(StorageError::new(format!(
                "coach proposal must contain between 1 and {MAX_PROPOSAL_CHANGES} changes"
            )));
        }
        for change in &proposal.changes {
            let reason = change.reason.trim();
            if reason.is_empty() || reason.chars().count() > MAX_PROPOSAL_REASON_CHARS {
                return Err(StorageError::new(
                    "every proposed change requires a bounded reason",
                ));
            }
        }
        let categories_json = categories_to_json(&proposal.categories)?;
        let _guard = self.mutation_guard()?;
        let mut connection = self.connection()?;
        let transaction =
            connection.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        let run_conversation: String = transaction
            .query_row(
                "SELECT conversation_id FROM coach_runs WHERE id = ?1",
                [&proposal.run_id],
                |row| row.get(0),
            )
            .optional()?
            .ok_or_else(|| StorageError::new("coach run was not found"))?;
        if run_conversation != proposal.conversation_id {
            return Err(StorageError::new(
                "coach proposal conversation does not match its run",
            ));
        }
        let id = random_id(&transaction)?;
        let now = now_utc();
        transaction.execute(
            "INSERT INTO coach_proposals(
                id, conversation_id, run_id, status, rationale, base_calendar_revision,
                payload_version, categories_json, dataset_revision, created_at_utc
             ) VALUES(?1, ?2, ?3, 'pending', ?4, ?5, 1, ?6, ?7, ?8)",
            params![
                id,
                proposal.conversation_id,
                proposal.run_id,
                rationale,
                proposal.base_calendar_revision,
                categories_json,
                proposal.dataset_revision,
                now,
            ],
        )?;
        for (ordinal, change) in proposal.changes.iter().enumerate() {
            let change_id: String =
                transaction.query_row("SELECT lower(hex(randomblob(16)))", [], |row| row.get(0))?;
            transaction.execute(
                "INSERT INTO coach_proposal_changes(
                    id, proposal_id, ordinal, operation, plan_id, expected_row_revision,
                    before_json, after_json, reason
                 ) VALUES(?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
                params![
                    change_id,
                    id,
                    ordinal as i64,
                    change.operation.as_str(),
                    change.plan_id,
                    change.expected_row_revision,
                    change.before_json,
                    change.after_json,
                    change.reason.trim(),
                ],
            )?;
        }
        transaction.commit()?;
        drop(connection);
        self.coach_proposal(&id)
    }

    pub fn coach_proposal(&self, id: &str) -> Result<ProposalRecord, StorageError> {
        let connection = self.connection()?;
        let mut record = connection
            .query_row(
                &format!("SELECT {PROPOSAL_COLUMNS} FROM coach_proposals WHERE id = ?1"),
                [id],
                proposal_from_row,
            )
            .optional()?
            .ok_or_else(|| StorageError::new("coach proposal was not found"))?;
        record.changes = load_proposal_changes(&connection, id)?;
        Ok(record)
    }

    pub fn list_coach_proposals(
        &self,
        conversation_id: &str,
    ) -> Result<Vec<ProposalRecord>, StorageError> {
        let connection = self.connection()?;
        let ids = {
            let mut statement = connection.prepare(
                "SELECT id FROM coach_proposals
                 WHERE conversation_id = ?1 ORDER BY created_at_utc DESC, id DESC",
            )?;
            statement
                .query_map([conversation_id], |row| row.get::<_, String>(0))?
                .collect::<Result<Vec<_>, _>>()?
        };
        ids.iter().map(|id| self.coach_proposal(id)).collect()
    }

    /// Pending proposals from interrupted or failed runs become abandoned.
    pub fn abandon_stale_coach_proposals(&self, run_id: &str) -> Result<usize, StorageError> {
        let _guard = self.mutation_guard()?;
        let connection = self.connection()?;
        let changed = connection.execute(
            "UPDATE coach_proposals
             SET status = 'abandoned', reviewed_at_utc = ?1
             WHERE run_id = ?2 AND status = 'pending'",
            params![now_utc(), run_id],
        )?;
        Ok(changed)
    }
}

fn tool_call_from_row(row: &rusqlite::Row<'_>) -> Result<ToolCallRecord, rusqlite::Error> {
    let categories: String = row.get(12)?;
    Ok(ToolCallRecord {
        id: row.get(0)?,
        run_id: row.get(1)?,
        conversation_id: row.get(2)?,
        ordinal: row.get(3)?,
        name: row.get(4)?,
        status: row.get(5)?,
        arguments_json: row.get(6)?,
        arguments_version: row.get(7)?,
        result_json: row.get(8)?,
        result_version: row.get(9)?,
        summary: row.get(10)?,
        error_code: row.get(11)?,
        categories: categories_from_json(&categories).map_err(|error| {
            rusqlite::Error::FromSqlConversionFailure(
                categories.len(),
                rusqlite::types::Type::Text,
                Box::new(error),
            )
        })?,
        dataset_revision: row.get(13)?,
        calendar_revision: row.get(14)?,
        started_at_utc: row.get(15)?,
        finished_at_utc: row.get(16)?,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::storage::{CURRENT_SCHEMA_VERSION, LibraryStorage};
    use std::path::PathBuf;

    fn temporary_storage(label: &str) -> (PathBuf, LibraryStorage) {
        let root = std::env::temp_dir().join(format!(
            "corre-platano-coach-{label}-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let storage = LibraryStorage::open(&root, "Europe/Madrid").unwrap();
        (root, storage)
    }

    #[test]
    fn upgrade_v8_database_keeps_legacy_lineage_untrusted_and_chat_visible() {
        use crate::coach::context::build_context_window;

        let (root, storage) = temporary_storage("upgrade-v8");
        let conversation = storage.create_coach_conversation(None).unwrap();
        let connection = storage.connection().unwrap();
        connection
            .execute_batch(
                "ALTER TABLE plans DROP COLUMN provenance_known;
             DROP TABLE IF EXISTS coach_verified_messages;
             DROP TABLE IF EXISTS coach_verified_runs;
             DROP TABLE coach_plan_lineage;
             ALTER TABLE coach_proposals DROP COLUMN lineage_verified;
             DELETE FROM schema_migrations WHERE version > 8;
             PRAGMA user_version = 8;",
            )
            .unwrap();
        connection.execute(
            "INSERT INTO coach_runs (id, conversation_id, provider, model, status, consent_revision, dataset_revision, calendar_revision, max_rounds, max_tool_calls, max_output_tokens, created_at_utc)
             VALUES ('legacy-run', ?1, 'opencode-go', 'test', 'finished', 1, 0, 0, 5, 8, 1024, 1)",
            [&conversation.id],
        ).unwrap();
        connection.execute(
            "INSERT INTO coach_messages (id, conversation_id, run_id, ordinal, role, status, content, consent_revision, categories_json, dataset_revision, calendar_revision, created_at_utc)
             VALUES ('legacy-user', ?1, NULL, 0, 'user', 'complete', 'My question', 1, '[]', 0, 0, 1),
                    ('legacy-assistant', ?1, 'legacy-run', 1, 'assistant', 'complete', 'Private old summary', 1, '[]', 0, 0, 1)",
            [&conversation.id],
        ).unwrap();
        let version: i64 = connection
            .pragma_query_value(None, "user_version", |row| row.get(0))
            .unwrap();
        assert_eq!(version, 8);
        drop(connection);
        drop(storage);

        let storage = LibraryStorage::open(&root, "Europe/Madrid").unwrap();
        assert_eq!(storage.schema_version().unwrap(), CURRENT_SCHEMA_VERSION);
        let connection = storage.connection().unwrap();
        let migration: i64 = connection
            .query_row(
                "SELECT COUNT(*) FROM schema_migrations WHERE version = 9",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(migration, 1);
        let markers: i64 = connection.query_row("SELECT (SELECT COUNT(*) FROM coach_verified_messages) + (SELECT COUNT(*) FROM coach_verified_runs)", [], |row| row.get(0)).unwrap();
        assert_eq!(markers, 0);
        drop(connection);
        assert_eq!(
            storage.list_coach_messages(&conversation.id).unwrap().len(),
            2
        );
        let replay = storage
            .list_replayable_coach_messages(&conversation.id, 200)
            .unwrap();
        let window = build_context_window(&replay, &ConsentSnapshot::initial());
        assert_eq!(window.messages.len(), 1);
        assert_eq!(window.messages[0].content, "My question");
        drop(storage);
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn upgrade_v8_invalidates_existing_lineage_markers() {
        assert_upgrade_invalidates_legacy_lineage_markers(8);
    }

    #[test]
    fn upgrade_v10_invalidates_existing_lineage_markers() {
        assert_upgrade_invalidates_legacy_lineage_markers(10);
    }

    fn assert_upgrade_invalidates_legacy_lineage_markers(version: i64) {
        use crate::coach::context::{NewMessage, build_context_window};
        let (root, storage) = temporary_storage(&format!("upgrade-v{version}-markers"));
        let conversation = storage.create_coach_conversation(None).unwrap();
        storage
            .begin_coach_run(&NewCoachRun {
                id: "legacy-marked-run".into(),
                conversation_id: conversation.id.clone(),
                provider: "opencode-go".into(),
                model: "test".into(),
                consent_revision: 1,
                dataset_revision: 0,
                calendar_revision: 0,
                limits: RunLimits {
                    max_rounds: 5,
                    max_tool_calls: 8,
                    max_output_tokens: 1024,
                },
            })
            .unwrap();
        storage
            .append_coach_message(&NewMessage {
                conversation_id: conversation.id.clone(),
                run_id: Some("legacy-marked-run".into()),
                role: MessageRole::Assistant,
                status: MessageStatus::Complete,
                content: "Old response with incomplete lineage".into(),
                consent_revision: 1,
                categories: vec![],
                dataset_revision: 0,
                calendar_revision: 0,
            })
            .unwrap();
        storage
            .finish_coach_run(
                "legacy-marked-run",
                RunStatus::Finished,
                Some(1),
                Default::default(),
                None,
            )
            .unwrap();
        let connection = storage.connection().unwrap();
        connection
            .execute_batch("ALTER TABLE plans DROP COLUMN provenance_known;")
            .unwrap();
        if version == 8 {
            // The intermediate schema-8 build wrote markers before migration 0009 existed.
            connection
                .execute_batch(
                    "DROP TABLE coach_plan_lineage;
                     ALTER TABLE coach_proposals DROP COLUMN lineage_verified;",
                )
                .unwrap();
        }
        connection
            .execute(
                "DELETE FROM schema_migrations WHERE version > ?1",
                [version],
            )
            .unwrap();
        connection
            .pragma_update(None, "user_version", version)
            .unwrap();
        drop(connection);
        drop(storage);
        let storage = LibraryStorage::open(&root, "Europe/Madrid").unwrap();
        assert_eq!(storage.schema_version().unwrap(), CURRENT_SCHEMA_VERSION);
        assert_eq!(
            storage.list_coach_conversations().unwrap()[0].id,
            conversation.id
        );
        assert_eq!(
            storage.coach_run("legacy-marked-run").unwrap().status,
            RunStatus::Finished
        );
        let messages = storage.list_coach_messages(&conversation.id).unwrap();
        assert_eq!(messages.len(), 1);
        assert_eq!(messages[0].content, "Old response with incomplete lineage");
        let replay = storage
            .list_replayable_coach_messages(&conversation.id, 200)
            .unwrap();
        let window = build_context_window(&replay, &ConsentSnapshot::initial());
        assert!(
            window.messages.is_empty(),
            "legacy assistant must not be replayed"
        );
        let markers: (i64, i64) = storage.connection().unwrap().query_row(
            "SELECT (SELECT COUNT(*) FROM coach_verified_messages), (SELECT COUNT(*) FROM coach_verified_runs)",
            [],
            |row| Ok((row.get(0)?, row.get(1)?)),
        ).unwrap();
        assert_eq!(markers, (0, 0));
        drop(storage);
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn restore_v8_snapshot_migrates_without_trusting_legacy_messages() {
        use crate::backup::{create_snapshot, restore_snapshot};
        use crate::coach::context::build_context_window;
        use std::io::{Read as _, Write as _};

        let source_dir = tempfile::tempdir().unwrap();
        let source = LibraryStorage::open(source_dir.path(), "Europe/Madrid").unwrap();
        let conversation = source.create_coach_conversation(None).unwrap();
        let connection = source.connection().unwrap();
        connection
            .execute_batch(
                "ALTER TABLE plans DROP COLUMN provenance_known;
             DROP TABLE coach_verified_messages;
             DROP TABLE coach_verified_runs;
             DROP TABLE coach_plan_lineage;
             ALTER TABLE coach_proposals DROP COLUMN lineage_verified;
             DELETE FROM schema_migrations WHERE version > 8;
             PRAGMA user_version = 8;",
            )
            .unwrap();
        connection.execute(
            "INSERT INTO coach_messages (id, conversation_id, run_id, ordinal, role, status, content, consent_revision, categories_json, dataset_revision, calendar_revision, created_at_utc)
             VALUES ('user', ?1, NULL, 0, 'user', 'complete', 'My question', 1, '[]', 0, 0, 1),
                    ('assistant', ?1, NULL, 1, 'assistant', 'complete', 'Old private summary', 1, '[]', 0, 0, 1)",
            [&conversation.id],
        ).unwrap();
        drop(connection);
        let snapshot = source_dir.path().join("v8.backup");
        create_snapshot(&source, &snapshot).unwrap();
        let destination_dir = tempfile::tempdir().unwrap();
        let destination = LibraryStorage::open(destination_dir.path(), "Europe/Madrid").unwrap();
        restore_snapshot(&destination, &snapshot).expect("restore and migrate schema-8 snapshot");
        assert_eq!(
            destination.schema_version().unwrap(),
            CURRENT_SCHEMA_VERSION
        );
        assert_eq!(
            destination
                .list_coach_messages(&conversation.id)
                .unwrap()
                .len(),
            2
        );
        let replay = destination
            .list_replayable_coach_messages(&conversation.id, 200)
            .unwrap();
        let window = build_context_window(&replay, &ConsentSnapshot::initial());
        assert_eq!(window.messages.len(), 1);
        assert_eq!(window.messages[0].content, "My question");

        let mut archive = zip::ZipArchive::new(std::fs::File::open(&snapshot).unwrap()).unwrap();
        let mut manifest_bytes = Vec::new();
        archive
            .by_name("manifest.json")
            .unwrap()
            .read_to_end(&mut manifest_bytes)
            .unwrap();
        let manifest: serde_json::Value = serde_json::from_slice(&manifest_bytes).unwrap();
        let mut database = Vec::new();
        archive
            .by_name("library.sqlite3")
            .unwrap()
            .read_to_end(&mut database)
            .unwrap();
        for (field, value) in [("schemaVersion", 9), ("datasetRevision", 99)] {
            let mut bad_manifest = manifest.clone();
            bad_manifest[field] = value.into();
            let bad_snapshot = source_dir.path().join(format!("bad-{field}.backup"));
            let mut writer = zip::ZipWriter::new(std::fs::File::create(&bad_snapshot).unwrap());
            let options = zip::write::SimpleFileOptions::default();
            writer.start_file("manifest.json", options).unwrap();
            writer
                .write_all(&serde_json::to_vec(&bad_manifest).unwrap())
                .unwrap();
            writer.start_file("library.sqlite3", options).unwrap();
            writer.write_all(&database).unwrap();
            writer.finish().unwrap();
            let error = restore_snapshot(&destination, &bad_snapshot).unwrap_err();
            assert!(error.to_string().contains("does not match its manifest"));
            assert_eq!(
                destination
                    .list_coach_messages(&conversation.id)
                    .unwrap()
                    .len(),
                2
            );
        }
    }

    #[test]
    fn legacy_assistants_and_late_legacy_runs_stay_local_after_upgrade() {
        use crate::coach::context::{NewMessage, build_context_window};

        let (root, storage) = temporary_storage("legacy-lineage");
        let conversation = storage.create_coach_conversation(None).unwrap();
        let mut message = NewMessage {
            conversation_id: conversation.id.clone(),
            run_id: None,
            role: MessageRole::User,
            status: MessageStatus::Complete,
            content: "My question".into(),
            consent_revision: 1,
            categories: vec![],
            dataset_revision: 0,
            calendar_revision: 0,
        };
        storage.append_coach_message(&message).unwrap();
        message.role = MessageRole::Assistant;
        message.content = "Old note-derived summary".into();
        storage.append_coach_message(&message).unwrap();
        let consent = storage
            .update_coach_consent(&[ConsentCategory::ActivityFacts], 1)
            .unwrap()
            .consent;
        // A legacy summary produced after revocation could still derive from older untagged history.
        message.consent_revision = consent.revision;
        message.content = "Later summary of the old note".into();
        message.categories = vec![ConsentCategory::ActivityFacts];
        storage.append_coach_message(&message).unwrap();
        let run = |id: &str| NewCoachRun {
            id: id.into(),
            conversation_id: conversation.id.clone(),
            provider: "opencode-go".into(),
            model: "test".into(),
            consent_revision: consent.revision,
            dataset_revision: 0,
            calendar_revision: 0,
            limits: RunLimits {
                max_rounds: 5,
                max_tool_calls: 8,
                max_output_tokens: 1024,
            },
        };
        storage.begin_coach_run(&run("old-run")).unwrap();
        // Simulate messages and runs from before lineage verification existed.
        storage
            .connection()
            .unwrap()
            .execute_batch("DELETE FROM coach_verified_messages; DELETE FROM coach_verified_runs;")
            .unwrap();

        let replay = storage
            .list_replayable_coach_messages(&conversation.id, 200)
            .unwrap();
        let window = build_context_window(&replay, &consent);
        assert_eq!(
            window
                .messages
                .iter()
                .map(|m| m.content.as_str())
                .collect::<Vec<_>>(),
            vec!["My question"]
        );
        assert_eq!(
            storage.list_coach_messages(&conversation.id).unwrap().len(),
            3
        );
        drop(storage);
        let storage = LibraryStorage::open(&root, "Europe/Madrid").unwrap();
        message.run_id = Some("old-run".into());
        message.content = "Late legacy response".into();
        storage.append_coach_message(&message).unwrap();
        storage
            .finish_coach_run(
                "old-run",
                RunStatus::Finished,
                Some(1),
                super::super::contract::CoachUsage::default(),
                None,
            )
            .unwrap();
        // Even if the legacy run is removed and SQLite clears message.run_id,
        // its late response must remain untrusted.
        storage
            .connection()
            .unwrap()
            .execute("DELETE FROM coach_runs WHERE id = ?1", ["old-run"])
            .unwrap();
        storage.begin_coach_run(&run("new-run")).unwrap();
        message.run_id = Some("new-run".into());
        message.content = "New safe response".into();
        message.categories = vec![ConsentCategory::ActivityFacts];
        storage.append_coach_message(&message).unwrap();
        let replay = storage
            .list_replayable_coach_messages(&conversation.id, 200)
            .unwrap();
        let window = build_context_window(&replay, &consent);
        assert_eq!(
            window
                .messages
                .iter()
                .map(|m| m.content.as_str())
                .collect::<Vec<_>>(),
            vec!["My question", "New safe response"]
        );
        assert_eq!(
            storage.list_coach_messages(&conversation.id).unwrap().len(),
            5
        );
        storage
            .finish_coach_run(
                "new-run",
                RunStatus::Finished,
                Some(1),
                super::super::contract::CoachUsage::default(),
                None,
            )
            .unwrap();
        let consent = storage
            .update_coach_consent(
                &[ConsentCategory::ActivityFacts, ConsentCategory::Notes],
                consent.revision,
            )
            .unwrap()
            .consent;
        let replay = storage
            .list_replayable_coach_messages(&conversation.id, 200)
            .unwrap();
        assert_eq!(build_context_window(&replay, &consent).messages.len(), 2);
        let consent = storage
            .update_coach_consent(&[ConsentCategory::Notes], consent.revision)
            .unwrap()
            .consent;
        let replay = storage
            .list_replayable_coach_messages(&conversation.id, 200)
            .unwrap();
        let window = build_context_window(&replay, &consent);
        assert_eq!(window.messages.len(), 1);
        assert_eq!(window.messages[0].content, "My question");
        assert_eq!(
            storage.list_coach_messages(&conversation.id).unwrap().len(),
            5
        );
        drop(storage);
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn assistant_written_without_lineage_marker_after_cutoff_is_not_replayed() {
        use crate::coach::context::{NewMessage, build_context_window};
        let (root, storage) = temporary_storage("unmarked-after-cutoff");
        let conversation = storage.create_coach_conversation(None).unwrap();
        storage
            .list_replayable_coach_messages(&conversation.id, 10)
            .unwrap();
        let message = NewMessage {
            conversation_id: conversation.id.clone(),
            run_id: None,
            role: MessageRole::Assistant,
            status: MessageStatus::Complete,
            content: "New trusted reply".into(),
            consent_revision: 1,
            categories: vec![],
            dataset_revision: 0,
            calendar_revision: 0,
        };
        let trusted = storage.append_coach_message(&message).unwrap();
        // Simulate an older application writing directly without the new marker.
        storage.connection().unwrap().execute(
            "INSERT INTO coach_messages (id, conversation_id, run_id, ordinal, role, status, content, consent_revision, categories_json, dataset_revision, calendar_revision, created_at_utc)
             SELECT 'unmarked', conversation_id, NULL, ordinal + 1, role, status, 'Unmarked old reply', consent_revision, categories_json, dataset_revision, calendar_revision, created_at_utc FROM coach_messages WHERE id = ?1",
            [&trusted.id],
        ).unwrap();
        let replay = storage
            .list_replayable_coach_messages(&conversation.id, 10)
            .unwrap();
        let window = build_context_window(&replay, &ConsentSnapshot::initial());
        assert_eq!(window.messages.len(), 1);
        assert_eq!(window.messages[0].content, "New trusted reply");
        assert_eq!(
            storage.list_coach_messages(&conversation.id).unwrap().len(),
            2
        );
        drop(storage);
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn migration_creates_default_config_and_empty_history() {
        let (root, storage) = temporary_storage("config");
        assert_eq!(storage.schema_version().unwrap(), CURRENT_SCHEMA_VERSION);
        let config = storage.coach_config().unwrap();
        assert_eq!(config.provider, "opencode-go");
        assert_eq!(config.consent.revision, 1);
        assert!(config.consent.is_enabled(ConsentCategory::ActivityFacts));
        assert!(!config.consent.is_enabled(ConsentCategory::Notes));
        assert!(storage.list_coach_conversations().unwrap().is_empty());
        drop(storage);
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn consent_updates_are_revision_checked() {
        let (root, storage) = temporary_storage("consent");
        let updated = storage
            .update_coach_consent(&[ConsentCategory::ActivityFacts], 1)
            .unwrap();
        assert_eq!(updated.consent.revision, 2);
        assert!(updated.consent.is_enabled(ConsentCategory::ActivityFacts));
        assert!(
            !updated
                .consent
                .is_enabled(ConsentCategory::GoalsAndSchedule)
        );
        assert!(
            storage
                .update_coach_consent(&[ConsentCategory::Notes], 1)
                .is_err()
        );
        drop(storage);
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn conversation_lifecycle_preserves_accepted_proposal_audit() {
        let (root, storage) = temporary_storage("conversation");
        let conversation = storage
            .create_coach_conversation(Some("  Week plan  "))
            .unwrap();
        assert_eq!(conversation.title.as_deref(), Some("Week plan"));
        let renamed = storage
            .rename_coach_conversation(&conversation.id, None)
            .unwrap();
        assert_eq!(renamed.title, None);

        let run = storage
            .begin_coach_run(&NewCoachRun {
                id: "run-1".to_owned(),
                conversation_id: conversation.id.clone(),
                provider: "opencode-go".to_owned(),
                model: "deepseek-v4-flash".to_owned(),
                consent_revision: 1,
                dataset_revision: 0,
                calendar_revision: 0,
                limits: RunLimits {
                    max_rounds: 5,
                    max_tool_calls: 8,
                    max_output_tokens: 1_024,
                },
            })
            .unwrap();
        assert_eq!(run.status, RunStatus::Active);

        let accepted = storage
            .insert_coach_proposal(&NewProposal {
                conversation_id: conversation.id.clone(),
                run_id: run.id.clone(),
                rationale: "Add a recovery day".to_owned(),
                base_calendar_revision: 0,
                categories: vec![ConsentCategory::GoalsAndSchedule],
                dataset_revision: 0,
                changes: vec![NewProposalChange {
                    operation: ProposalChangeOperation::Create,
                    plan_id: None,
                    expected_row_revision: None,
                    before_json: None,
                    after_json: Some("{}".to_owned()),
                    reason: "Recovery".to_owned(),
                }],
            })
            .unwrap();
        assert_eq!(accepted.status, ProposalStatus::Pending);
        assert_eq!(accepted.changes.len(), 1);

        // Simulate acceptance by marking the proposal accepted, then delete
        // the conversation. The audit record survives with a null link.
        storage
            .connection()
            .unwrap()
            .execute(
                "UPDATE coach_proposals SET status = 'accepted', apply_idempotency_key = 'proposal-1'
                 WHERE id = ?1",
                [&accepted.id],
            )
            .unwrap();
        assert!(storage.delete_coach_conversation(&conversation.id).is_err());
        assert_eq!(
            storage.coach_run(&run.id).unwrap().status,
            RunStatus::Active
        );
        assert_eq!(
            storage
                .coach_proposal(&accepted.id)
                .unwrap()
                .conversation_id,
            Some(conversation.id.clone())
        );
        assert!(
            storage
                .update_coach_consent(&[ConsentCategory::Notes], 1)
                .is_err()
        );

        storage
            .finish_coach_run(
                &run.id,
                RunStatus::Finished,
                Some(1),
                Default::default(),
                None,
            )
            .unwrap();
        storage.delete_coach_conversation(&conversation.id).unwrap();
        let retained = storage.coach_proposal(&accepted.id).unwrap();
        assert_eq!(retained.status, ProposalStatus::Accepted);
        assert_eq!(retained.conversation_id, None);
        assert!(retained.rationale.is_empty());
        assert_eq!(retained.apply_response_json, None);
        assert_eq!(retained.changes.len(), 1);
        assert!(retained.changes[0].reason.is_empty());
        assert_eq!(retained.changes[0].before_json, None);
        assert_eq!(retained.changes[0].after_json, None);
        assert_eq!(
            storage.list_coach_conversations().unwrap().len(),
            0,
            "conversation is removed"
        );
        drop(storage);
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn one_active_run_is_enforced_and_interruption_is_recoverable() {
        let (root, storage) = temporary_storage("runs");
        let conversation = storage.create_coach_conversation(None).unwrap();
        let new_run = |id: &str| NewCoachRun {
            id: id.to_owned(),
            conversation_id: conversation.id.clone(),
            provider: "opencode-go".to_owned(),
            model: "deepseek-v4-flash".to_owned(),
            consent_revision: 1,
            dataset_revision: 0,
            calendar_revision: 0,
            limits: RunLimits {
                max_rounds: 5,
                max_tool_calls: 8,
                max_output_tokens: 1_024,
            },
        };
        storage.begin_coach_run(&new_run("run-a")).unwrap();
        assert!(storage.begin_coach_run(&new_run("run-b")).is_err());
        assert_eq!(storage.interrupt_active_coach_runs().unwrap(), 1);
        let interrupted = storage.coach_run("run-a").unwrap();
        assert_eq!(interrupted.status, RunStatus::Interrupted);
        assert!(interrupted.finished_at_utc.is_some());
        // A late terminal transition for an already-terminal run is a no-op.
        let again = storage
            .finish_coach_run(
                "run-a",
                RunStatus::Finished,
                Some(1),
                super::super::contract::CoachUsage::default(),
                None,
            )
            .unwrap();
        assert_eq!(again.status, RunStatus::Interrupted);
        drop(storage);
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn message_ordinals_follow_conversation_order() {
        let (root, storage) = temporary_storage("messages");
        let conversation = storage.create_coach_conversation(None).unwrap();
        let base = crate::coach::context::NewMessage {
            conversation_id: conversation.id.clone(),
            run_id: None,
            role: MessageRole::User,
            status: MessageStatus::Complete,
            content: "hello".to_owned(),
            consent_revision: 1,
            categories: vec![ConsentCategory::ActivityFacts],
            dataset_revision: 0,
            calendar_revision: 0,
        };
        let first = storage.append_coach_message(&base).unwrap();
        assert_eq!(first.ordinal, 0);
        assert_eq!(
            storage
                .coach_conversation(&conversation.id)
                .unwrap()
                .title
                .as_deref(),
            Some("hello")
        );
        let mut second_input = base.clone();
        second_input.role = MessageRole::Assistant;
        second_input.content = "hi".to_owned();
        let second = storage.append_coach_message(&second_input).unwrap();
        assert_eq!(second.ordinal, 1);
        let messages = storage.list_coach_messages(&conversation.id).unwrap();
        assert_eq!(messages.len(), 2);
        assert_eq!(messages[0].role, MessageRole::User);
        assert_eq!(messages[1].role, MessageRole::Assistant);
        drop(storage);
        let _ = std::fs::remove_dir_all(root);
    }
}
