//! Provider-neutral coach contracts.
//!
//! Everything in this module is owned by CorrePlatano: Rig and provider wire
//! types never cross this boundary. React consumes these normalized types
//! through Tauri commands and per-request channels.

use serde::{Deserialize, Serialize};

/// The only provider exposed in product configuration.
pub const COACH_PROVIDER_ID: &str = "opencode-go";

/// Production response cap. The S0 probe keeps its smaller experimental cap.
/// MVP agentic headroom: long answers and multi-step tool work are expected,
/// so this is deliberately far above the token count a single answer needs.
pub const COACH_PRODUCTION_MAX_OUTPUT_TOKENS: u64 = 32_768;
/// Model/tool rounds allowed for one production request.
pub const COACH_PRODUCTION_MAX_ROUNDS: usize = 32;
/// Tool executions allowed across one production request.
pub const COACH_PRODUCTION_MAX_TOOL_CALLS: usize = 2_000;
/// Upper bound of a single production user message.
pub const COACH_MAX_USER_MESSAGE_CHARS: usize = 8_000;
/// Context assembly target before provider serialization. Roughly 64K tokens
/// at four characters per token.
pub const COACH_MAX_CONTEXT_CHARS: usize = 256_000;
/// Maximum serialized tool result payload handed back to the model.
pub const COACH_MAX_TOOL_RESULT_BYTES: usize = 256 * 1024;
/// Provider connection timeout.
pub const COACH_CONNECT_TIMEOUT_SECONDS: u64 = 20;

pub const MAX_ACTIVITY_QUERY_DAYS: i64 = 1_096;
pub const MAX_ACTIVITY_PAGE_SIZE: usize = 200;
pub const MAX_SCHEDULE_DAYS: i64 = 366;
pub const MAX_NOTE_QUERY_CHARS: usize = 500;
pub const MAX_NOTE_RESULTS: usize = 50;
pub const MAX_METRIC_POINTS: usize = 2_000;
pub const MAX_PROPOSAL_CHANGES: usize = 100;

/// Consent categories that can be sent to the configured provider.
///
/// Route coordinates are deliberately not a category: exact or downsampled
/// GPS coordinates are never part of the outbound contract in the MVP.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum ConsentCategory {
    ActivityFacts,
    DeterministicMetrics,
    GoalsAndSchedule,
    PlanningContext,
    Notes,
}

impl ConsentCategory {
    pub const ALL: [ConsentCategory; 5] = [
        ConsentCategory::ActivityFacts,
        ConsentCategory::DeterministicMetrics,
        ConsentCategory::GoalsAndSchedule,
        ConsentCategory::PlanningContext,
        ConsentCategory::Notes,
    ];

    /// Categories enabled on a clean install. Notes are opt-in and start off.
    pub const DEFAULTS_ON: [ConsentCategory; 4] = [
        ConsentCategory::ActivityFacts,
        ConsentCategory::DeterministicMetrics,
        ConsentCategory::GoalsAndSchedule,
        ConsentCategory::PlanningContext,
    ];

    pub fn as_str(self) -> &'static str {
        match self {
            ConsentCategory::ActivityFacts => "activityFacts",
            ConsentCategory::DeterministicMetrics => "deterministicMetrics",
            ConsentCategory::GoalsAndSchedule => "goalsAndSchedule",
            ConsentCategory::PlanningContext => "planningContext",
            ConsentCategory::Notes => "notes",
        }
    }
}

/// Versioned consent for the configured provider.
///
/// The revision increments on every owner change so stored runs, tool results,
/// evidence, and proposals can record the lineage they were produced under.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConsentSnapshot {
    pub revision: i64,
    pub enabled: Vec<ConsentCategory>,
}

impl ConsentSnapshot {
    pub fn initial() -> Self {
        Self {
            revision: 1,
            enabled: ConsentCategory::DEFAULTS_ON.to_vec(),
        }
    }

    pub fn is_enabled(&self, category: ConsentCategory) -> bool {
        self.enabled.contains(&category)
    }

    /// Returns a normalized snapshot: sorted, deduplicated, and bounded to
    /// known categories. Fails when nothing remains enabled.
    pub fn normalized(revision: i64, enabled: &[ConsentCategory]) -> Result<Self, String> {
        if revision < 1 {
            return Err("consent revision must be positive".to_owned());
        }
        let mut normalized: Vec<ConsentCategory> = Vec::new();
        for category in ConsentCategory::ALL {
            if enabled.contains(&category) {
                normalized.push(category);
            }
        }
        if normalized.is_empty() {
            return Err("at least one consent category must remain enabled".to_owned());
        }
        Ok(Self {
            revision,
            enabled: normalized,
        })
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum CoachErrorCode {
    MissingCredential,
    InvalidCredential,
    Offline,
    Timeout,
    RateLimited,
    ModelUnavailable,
    ProviderProtocol,
    MalformedToolArguments,
    ToolLimitExceeded,
    LocalDataChanged,
    StorageFailure,
    Cancelled,
}

impl CoachErrorCode {
    pub fn retryable(self) -> bool {
        matches!(
            self,
            CoachErrorCode::Offline
                | CoachErrorCode::Timeout
                | CoachErrorCode::RateLimited
                | CoachErrorCode::LocalDataChanged
        )
    }
}

/// Normalized terminal failure. Never carries keys, raw bodies, or private
/// payloads that may echo context.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CoachError {
    pub code: CoachErrorCode,
    pub message: String,
    pub retryable: bool,
}

impl CoachError {
    pub fn new(code: CoachErrorCode, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
            retryable: code.retryable(),
        }
    }
}

/// Provider-reported usage. Missing counts stay missing rather than zero.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CoachUsage {
    pub input_tokens: Option<u64>,
    pub output_tokens: Option<u64>,
    pub total_tokens: Option<u64>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum EvidenceKind {
    Activity,
    Lap,
    Goal,
    Plan,
    Metric,
    Note,
}

/// Application-owned evidence reference. Only references actually returned by
/// a run are resolvable; fabricated citation syntax is ignored by the UI.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EvidenceRef {
    /// Stable token generated per run, e.g. `E1`.
    pub reference: String,
    pub kind: EvidenceKind,
    pub entity_id: String,
    pub label: String,
    pub value_summary: String,
    pub units: Option<String>,
    pub origin: Option<String>,
    pub quality: Option<String>,
    pub method_version: Option<String>,
    pub dataset_revision: i64,
    pub calendar_revision: Option<i64>,
}

/// Allowlisted tool names available to the model.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CoachToolName {
    QueryActivities,
    GetActivityDetail,
    GetTrainingSummary,
    GetMetricSeries,
    GetGoalsAndSchedule,
    SearchNotes,
    ProposePlanChanges,
}

impl CoachToolName {
    pub const ALL: [CoachToolName; 7] = [
        CoachToolName::QueryActivities,
        CoachToolName::GetActivityDetail,
        CoachToolName::GetTrainingSummary,
        CoachToolName::GetMetricSeries,
        CoachToolName::GetGoalsAndSchedule,
        CoachToolName::SearchNotes,
        CoachToolName::ProposePlanChanges,
    ];

    pub fn wire_name(self) -> &'static str {
        match self {
            CoachToolName::QueryActivities => "query_activities",
            CoachToolName::GetActivityDetail => "get_activity_detail",
            CoachToolName::GetTrainingSummary => "get_training_summary",
            CoachToolName::GetMetricSeries => "get_metric_series",
            CoachToolName::GetGoalsAndSchedule => "get_goals_and_schedule",
            CoachToolName::SearchNotes => "search_notes",
            CoachToolName::ProposePlanChanges => "propose_plan_changes",
        }
    }

    pub fn from_wire(name: &str) -> Option<Self> {
        Self::ALL
            .iter()
            .copied()
            .find(|tool| tool.wire_name() == name)
    }

    pub fn requires_category(self) -> Option<ConsentCategory> {
        match self {
            CoachToolName::SearchNotes => Some(ConsentCategory::Notes),
            CoachToolName::GetGoalsAndSchedule => Some(ConsentCategory::GoalsAndSchedule),
            _ => None,
        }
    }
}

/// Payload of one ordered request event. The Tauri channel wraps this in
/// [`CoachEventEnvelope`] with the request ID and sequence number.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum CoachEventPayload {
    Started {
        model: String,
        upstream: String,
        max_rounds: usize,
        max_tool_calls: usize,
        max_output_tokens: u64,
        consent_revision: i64,
        dataset_revision: i64,
        calendar_revision: i64,
    },
    TextDelta {
        text: String,
    },
    ToolStarted {
        call_id: String,
        name: String,
    },
    ToolFinished {
        call_id: String,
        name: String,
        summary: String,
        evidence: Vec<EvidenceRef>,
        dataset_revision: i64,
        calendar_revision: Option<i64>,
    },
    ProposalReady {
        proposal_id: String,
    },
    Usage {
        usage: CoachUsage,
    },
    Finished {
        rounds: usize,
        message_id: Option<String>,
    },
    Cancelled,
    Failed {
        error: CoachError,
    },
}

impl CoachEventPayload {
    pub fn is_terminal(&self) -> bool {
        matches!(
            self,
            CoachEventPayload::Finished { .. }
                | CoachEventPayload::Cancelled
                | CoachEventPayload::Failed { .. }
        )
    }
}

/// Ordered event emitted on the per-request channel.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CoachEventEnvelope {
    pub request_id: String,
    pub sequence: u64,
    #[serde(flatten)]
    pub payload: CoachEventPayload,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn initial_consent_enables_documented_defaults_and_disables_notes() {
        let consent = ConsentSnapshot::initial();
        assert_eq!(consent.revision, 1);
        assert!(consent.is_enabled(ConsentCategory::ActivityFacts));
        assert!(consent.is_enabled(ConsentCategory::DeterministicMetrics));
        assert!(consent.is_enabled(ConsentCategory::GoalsAndSchedule));
        assert!(consent.is_enabled(ConsentCategory::PlanningContext));
        assert!(!consent.is_enabled(ConsentCategory::Notes));
    }

    #[test]
    fn consent_normalization_sorts_deduplicates_and_requires_one_category() {
        let normalized = ConsentSnapshot::normalized(
            3,
            &[
                ConsentCategory::Notes,
                ConsentCategory::ActivityFacts,
                ConsentCategory::Notes,
            ],
        )
        .unwrap();
        assert_eq!(
            normalized.enabled,
            vec![ConsentCategory::ActivityFacts, ConsentCategory::Notes]
        );
        assert!(ConsentSnapshot::normalized(0, &[ConsentCategory::Notes]).is_err());
        assert!(ConsentSnapshot::normalized(1, &[]).is_err());
    }

    #[test]
    fn serializes_consent_categories_with_stable_wire_ids() {
        assert_eq!(
            serde_json::to_string(&ConsentCategory::ActivityFacts).unwrap(),
            r#""activityFacts""#
        );
        assert_eq!(
            serde_json::from_str::<ConsentCategory>(r#""planningContext""#).unwrap(),
            ConsentCategory::PlanningContext
        );
    }

    #[test]
    fn tool_names_round_trip_and_notes_requires_note_consent() {
        for tool in CoachToolName::ALL {
            assert_eq!(CoachToolName::from_wire(tool.wire_name()), Some(tool));
        }
        assert_eq!(CoachToolName::from_wire("run_sql"), None);
        assert_eq!(
            CoachToolName::SearchNotes.requires_category(),
            Some(ConsentCategory::Notes)
        );
        assert_eq!(
            CoachToolName::GetGoalsAndSchedule.requires_category(),
            Some(ConsentCategory::GoalsAndSchedule)
        );
        assert_eq!(CoachToolName::QueryActivities.requires_category(), None);
    }

    #[test]
    fn retryability_follows_the_documented_error_table() {
        assert!(CoachErrorCode::Offline.retryable());
        assert!(CoachErrorCode::Timeout.retryable());
        assert!(CoachErrorCode::RateLimited.retryable());
        assert!(CoachErrorCode::LocalDataChanged.retryable());
        assert!(!CoachErrorCode::InvalidCredential.retryable());
        assert!(!CoachErrorCode::MissingCredential.retryable());
        assert!(!CoachErrorCode::ModelUnavailable.retryable());
        assert!(!CoachErrorCode::ProviderProtocol.retryable());
        assert!(!CoachErrorCode::ToolLimitExceeded.retryable());
        assert!(!CoachErrorCode::Cancelled.retryable());
    }

    #[test]
    fn event_envelope_flattens_kind_and_sequence() {
        let event = CoachEventEnvelope {
            request_id: "run-1".to_owned(),
            sequence: 4,
            payload: CoachEventPayload::TextDelta {
                text: "hola".to_owned(),
            },
        };
        let value = serde_json::to_value(&event).unwrap();
        assert_eq!(value["requestId"], "run-1");
        assert_eq!(value["sequence"], 4);
        assert_eq!(value["kind"], "textDelta");
        assert_eq!(value["text"], "hola");
        assert!(!event.payload.is_terminal());

        let finished = CoachEventPayload::Finished {
            rounds: 2,
            message_id: Some("message-1".to_owned()),
        };
        assert!(finished.is_terminal());
        assert!(CoachEventPayload::Cancelled.is_terminal());
        assert!(
            CoachEventPayload::Failed {
                error: CoachError::new(CoachErrorCode::Timeout, "timed out"),
            }
            .is_terminal()
        );
    }

    #[test]
    fn usage_keeps_absent_counts_absent() {
        let usage = CoachUsage::default();
        assert_eq!(usage.input_tokens, None);
        let value = serde_json::to_value(usage).unwrap();
        assert_eq!(value["inputTokens"], serde_json::Value::Null);
    }

    #[test]
    fn production_limits_match_the_current_runtime_contract() {
        assert_eq!(COACH_PRODUCTION_MAX_OUTPUT_TOKENS, 32_768);
        assert_eq!(COACH_PRODUCTION_MAX_ROUNDS, 32);
        assert_eq!(COACH_PRODUCTION_MAX_TOOL_CALLS, 2_000);
        assert_eq!(COACH_MAX_USER_MESSAGE_CHARS, 8_000);
        assert_eq!(COACH_MAX_CONTEXT_CHARS, 256_000);
        assert_eq!(COACH_MAX_TOOL_RESULT_BYTES, 256 * 1024);
        assert_eq!(MAX_ACTIVITY_QUERY_DAYS, 1_096);
        assert_eq!(MAX_ACTIVITY_PAGE_SIZE, 200);
        assert_eq!(MAX_SCHEDULE_DAYS, 366);
        assert_eq!(MAX_NOTE_QUERY_CHARS, 500);
        assert_eq!(MAX_NOTE_RESULTS, 50);
        assert_eq!(MAX_METRIC_POINTS, 2_000);
        assert_eq!(MAX_PROPOSAL_CHANGES, 100);
    }
}
