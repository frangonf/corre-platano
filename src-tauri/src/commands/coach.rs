//! Production coach Tauri commands.
//!
//! Rust owns provider execution, consent filtering, context construction,
//! tools, persistence, and planner application. React consumes typed results
//! and ordered request-scoped events only.

use std::{
    collections::HashMap,
    sync::{
        Arc,
        atomic::{AtomicBool, AtomicU64, Ordering},
    },
};

use serde::Serialize;
use tauri::{Emitter as _, State, ipc::Channel};

use crate::{
    coach::{
        COACH_REQUEST_TIMEOUT_SECONDS, CoachEventEnvelope, CoachEventPayload, CoachProbeRuns,
        CoachProvider, ConsentCategory, ConsentSnapshot,
        context::{ContextWindow, NewMessage, build_context_window, union_categories},
        contract::{
            COACH_PRODUCTION_MAX_OUTPUT_TOKENS, COACH_PRODUCTION_MAX_ROUNDS,
            COACH_PRODUCTION_MAX_TOOL_CALLS, CoachError, CoachErrorCode, CoachUsage,
        },
        provider::{
            COACH_BASE_URL, COACH_UPSTREAM, CoachSink, ProductionRunParams, run_production_stream,
        },
        records::{
            Conversation, MessageRole, MessageStatus, NewCoachRun, ProposalRecord, RunLimits,
            RunStatus,
        },
        tools::{ToolRuntime, production_tools},
    },
    commands::credentials::development_open_code_go_key,
    credentials::{
        CredentialStatus, delete_provider_key, load_provider_key, provider_key_status_with_default,
        save_provider_key,
    },
    library::LibraryRuntime,
    platform_credentials::PlatformCredentialVault,
    storage::{LibraryStorage, StorageError},
};

const PRODUCT_PROVIDER: CoachProvider = CoachProvider::OpenCodeGo;
const PRODUCT_MODEL: &str = "deepseek-v4-flash";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CoachConfigView {
    pub provider: String,
    pub consent_revision: i64,
    pub enabled_categories: Vec<ConsentCategory>,
    pub key_configured: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CoachConversationDetail {
    pub conversation: Conversation,
    pub messages: Vec<crate::coach::records::CoachMessage>,
    pub proposals: Vec<ProposalRecord>,
    pub evidence_by_run: HashMap<String, Vec<crate::coach::EvidenceRef>>,
    pub tool_calls_by_run: HashMap<String, Vec<CoachToolReceipt>>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CoachToolReceipt {
    pub id: String,
    pub run_id: String,
    pub conversation_id: String,
    pub ordinal: i64,
    pub name: String,
    pub status: String,
    pub summary: Option<String>,
    pub error_code: Option<String>,
    pub categories: Vec<ConsentCategory>,
    pub dataset_revision: i64,
    pub calendar_revision: Option<i64>,
    pub started_at_utc: i64,
    pub finished_at_utc: Option<i64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CoachKeyTest {
    pub ok: bool,
    pub code: String,
    pub message: String,
}

/// Ordered event channel sink with late-event suppression.
struct ChannelSink {
    request_id: String,
    events: Channel<CoachEventEnvelope>,
    sequence: AtomicU64,
    terminal: AtomicBool,
}

impl ChannelSink {
    fn new(request_id: String, events: Channel<CoachEventEnvelope>) -> Self {
        Self {
            request_id,
            events,
            sequence: AtomicU64::new(0),
            terminal: AtomicBool::new(false),
        }
    }
}

impl CoachSink for ChannelSink {
    fn emit(&self, payload: CoachEventPayload) -> Result<(), String> {
        if self.terminal.load(Ordering::SeqCst) && !payload.is_terminal() {
            return Ok(());
        }
        let sequence = self.sequence.fetch_add(1, Ordering::SeqCst) + 1;
        let envelope = CoachEventEnvelope {
            request_id: self.request_id.clone(),
            sequence,
            payload,
        };
        if envelope.payload.is_terminal() {
            self.terminal.store(true, Ordering::SeqCst);
        }
        self.events
            .send(envelope)
            .map_err(|error| format!("Coach event channel failed: {error}"))
    }
}

fn config_view(
    storage: &crate::storage::LibraryStorage,
    key_configured: bool,
) -> Result<CoachConfigView, String> {
    let config = storage.coach_config().map_err(|error| error.to_string())?;
    Ok(CoachConfigView {
        provider: config.provider,
        consent_revision: config.consent.revision,
        enabled_categories: config.consent.enabled,
        key_configured,
    })
}

fn key_configured() -> Result<bool, String> {
    let status = provider_key_status_with_default(
        &PlatformCredentialVault,
        PRODUCT_PROVIDER,
        development_open_code_go_key(),
    )?;
    Ok(status.configured)
}

/// Probe builds copy the ignored development key into secure storage when the
/// OpenCode Go account is empty, before any authenticated request.
fn ensure_probe_key() -> Result<(), String> {
    provider_key_status_with_default(
        &PlatformCredentialVault,
        PRODUCT_PROVIDER,
        development_open_code_go_key(),
    )?;
    Ok(())
}

#[tauri::command]
pub fn coach_config(library: State<'_, LibraryRuntime>) -> Result<CoachConfigView, String> {
    config_view(&library.storage, key_configured()?)
}

#[tauri::command]
pub fn update_coach_consent(
    library: State<'_, LibraryRuntime>,
    enabled_categories: Vec<ConsentCategory>,
    expected_revision: i64,
) -> Result<CoachConfigView, String> {
    library
        .storage
        .update_coach_consent(&enabled_categories, expected_revision)
        .map_err(|error| error.to_string())?;
    config_view(&library.storage, key_configured()?)
}

#[tauri::command]
pub fn coach_key_status() -> Result<CredentialStatus, String> {
    provider_key_status_with_default(
        &PlatformCredentialVault,
        PRODUCT_PROVIDER,
        development_open_code_go_key(),
    )
}

#[tauri::command]
pub fn save_coach_key(key: String) -> Result<CredentialStatus, String> {
    save_provider_key(&PlatformCredentialVault, PRODUCT_PROVIDER, &key)
}

#[tauri::command]
pub fn delete_coach_key() -> Result<CredentialStatus, String> {
    delete_provider_key(&PlatformCredentialVault, PRODUCT_PROVIDER)
}

/// Minimal bounded request without athlete context. Reports authentication,
/// model availability, network, timeout, and protocol outcomes.
#[tauri::command]
pub async fn test_coach_key() -> Result<CoachKeyTest, String> {
    ensure_probe_key()?;
    let key = load_provider_key(&PlatformCredentialVault, PRODUCT_PROVIDER)?;
    let client = reqwest::Client::builder()
        .connect_timeout(std::time::Duration::from_secs(10))
        .timeout(std::time::Duration::from_secs(
            COACH_REQUEST_TIMEOUT_SECONDS,
        ))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|error| error.to_string())?;
    let response = client
        .post(format!("{COACH_BASE_URL}/chat/completions"))
        .bearer_auth(key)
        .json(&serde_json::json!({
            "model": PRODUCT_MODEL,
            "messages": [{ "role": "user", "content": "Reply with OK." }],
            "max_tokens": 8,
            "stream": false,
        }))
        .send()
        .await;
    let result = match response {
        Ok(response) if response.status().is_success() => CoachKeyTest {
            ok: true,
            code: "ok".to_owned(),
            message: format!("{COACH_UPSTREAM} accepted the stored key and model."),
        },
        Ok(response) => {
            let status = response.status().as_u16();
            let (code, message) = match status {
                401 | 403 => (
                    "invalidCredential",
                    "OpenCode Go rejected the stored key.".to_owned(),
                ),
                404 => (
                    "modelUnavailable",
                    "The configured model is not available on OpenCode Go.".to_owned(),
                ),
                429 => (
                    "rateLimited",
                    "OpenCode Go rate-limited the test request. Try again later.".to_owned(),
                ),
                _ => (
                    "providerProtocol",
                    format!("OpenCode Go returned HTTP {status}."),
                ),
            };
            CoachKeyTest {
                ok: false,
                code: code.to_owned(),
                message,
            }
        }
        Err(error) if error.is_timeout() => CoachKeyTest {
            ok: false,
            code: "timeout".to_owned(),
            message: "OpenCode Go timed out before completing the test.".to_owned(),
        },
        Err(_) => CoachKeyTest {
            ok: false,
            code: "offline".to_owned(),
            message: "Could not reach OpenCode Go. Check the network connection.".to_owned(),
        },
    };
    Ok(result)
}

#[tauri::command]
pub fn create_coach_conversation(
    library: State<'_, LibraryRuntime>,
    title: Option<String>,
) -> Result<Conversation, String> {
    library
        .storage
        .create_coach_conversation(title.as_deref())
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn list_coach_conversations(
    library: State<'_, LibraryRuntime>,
) -> Result<Vec<Conversation>, String> {
    library
        .storage
        .list_coach_conversations()
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn rename_coach_conversation(
    library: State<'_, LibraryRuntime>,
    conversation_id: String,
    title: Option<String>,
) -> Result<Conversation, String> {
    library
        .storage
        .rename_coach_conversation(&conversation_id, title.as_deref())
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn delete_coach_conversation(
    library: State<'_, LibraryRuntime>,
    conversation_id: String,
) -> Result<(), String> {
    library
        .storage
        .delete_coach_conversation(&conversation_id)
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn coach_conversation_detail(
    library: State<'_, LibraryRuntime>,
    conversation_id: String,
) -> Result<CoachConversationDetail, String> {
    let conversation = library
        .storage
        .coach_conversation(&conversation_id)
        .map_err(|error| error.to_string())?;
    let messages = library
        .storage
        .list_coach_messages(&conversation_id)
        .map_err(|error| error.to_string())?;
    let proposals = library
        .storage
        .list_coach_proposals(&conversation_id)
        .map_err(|error| error.to_string())?;
    let mut evidence_by_run = HashMap::new();
    let mut tool_calls_by_run = HashMap::new();
    for run_id in messages
        .iter()
        .filter_map(|message| message.run_id.as_ref())
    {
        if !evidence_by_run.contains_key(run_id) {
            let evidence = library
                .storage
                .list_coach_evidence(run_id)
                .map_err(|error| error.to_string())?;
            evidence_by_run.insert(run_id.clone(), evidence);
            let receipts = library
                .storage
                .list_coach_tool_calls(run_id)
                .map_err(|error| error.to_string())?
                .into_iter()
                .map(|call| CoachToolReceipt {
                    id: call.id,
                    run_id: call.run_id,
                    conversation_id: call.conversation_id,
                    ordinal: call.ordinal,
                    name: call.name,
                    status: call.status,
                    summary: call.summary,
                    error_code: call.error_code,
                    categories: call.categories,
                    dataset_revision: call.dataset_revision,
                    calendar_revision: call.calendar_revision,
                    started_at_utc: call.started_at_utc,
                    finished_at_utc: call.finished_at_utc,
                })
                .collect();
            tool_calls_by_run.insert(run_id.clone(), receipts);
        }
    }
    Ok(CoachConversationDetail {
        conversation,
        messages,
        proposals,
        evidence_by_run,
        tool_calls_by_run,
    })
}

#[tauri::command]
pub fn list_coach_proposals(
    library: State<'_, LibraryRuntime>,
    conversation_id: String,
) -> Result<Vec<ProposalRecord>, String> {
    library
        .storage
        .list_coach_proposals(&conversation_id)
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn cancel_coach_request(run_id: String, runs: State<'_, CoachProbeRuns>) -> bool {
    runs.cancel(&run_id)
}

/// One production coach request. The command returns when the run reaches a
/// terminal state; ordered events stream through `events`.
#[tauri::command]
pub async fn start_coach_request(
    app: tauri::AppHandle,
    library: State<'_, LibraryRuntime>,
    runs: State<'_, CoachProbeRuns>,
    conversation_id: String,
    request_id: String,
    prompt: String,
    events: Channel<CoachEventEnvelope>,
) -> Result<(), String> {
    let prompt = crate::coach::validate_prompt(&prompt)?.to_owned();
    let storage = library.storage.clone();
    let sink: Arc<dyn CoachSink> = Arc::new(ChannelSink::new(request_id.clone(), events.clone()));

    let config = storage.coach_config().map_err(|error| error.to_string())?;
    let consent = config.consent.clone();
    let conversation = storage
        .coach_conversation(&conversation_id)
        .map_err(|error| error.to_string())?;

    let cancellation = runs.begin(&request_id)?;
    let mut started = false;
    let result = run_request(
        &app,
        storage.clone(),
        sink.clone(),
        conversation.id,
        request_id.clone(),
        prompt,
        consent,
        cancellation,
        &mut started,
    )
    .await;
    if let Err(message) = &result {
        // Also release the consent/restore guard if the run exits before its normal terminal path.
        let error = CoachError::new(CoachErrorCode::StorageFailure, message.clone());
        if started {
            let _ = storage.finish_coach_run(
                &request_id,
                RunStatus::Failed,
                None,
                CoachUsage::default(),
                Some(&error),
            );
            let _ = storage.abandon_stale_coach_proposals(&request_id);
        }
        let _ = sink.emit(CoachEventPayload::Failed { error });
    }
    runs.finish(&request_id);
    Ok(())
}

#[allow(clippy::too_many_arguments)]
async fn run_request(
    app: &tauri::AppHandle,
    storage: crate::storage::LibraryStorage,
    sink: Arc<dyn CoachSink>,
    conversation_id: String,
    request_id: String,
    prompt: String,
    consent: ConsentSnapshot,
    cancellation: tokio_util::sync::CancellationToken,
    started: &mut bool,
) -> Result<(), String> {
    let key = {
        ensure_probe_key()?;
        load_provider_key(&PlatformCredentialVault, PRODUCT_PROVIDER)?
    };
    let PreparedCoachRun {
        dataset_revision,
        calendar_revision,
        today,
        timezone,
        window,
    } = prepare_coach_run(&storage, &conversation_id, &request_id, &prompt, &consent)
        .map_err(|error| error.to_string())?;
    *started = true;

    let tool_runtime = Arc::new(
        ToolRuntime::new(
            storage.clone(),
            consent.clone(),
            request_id.clone(),
            conversation_id.clone(),
            dataset_revision,
            calendar_revision,
            sink.clone(),
        )
        .with_history_categories(window.categories.clone()),
    );
    let tools = production_tools(tool_runtime.clone());

    sink.emit(CoachEventPayload::Started {
        model: PRODUCT_MODEL.to_owned(),
        upstream: COACH_UPSTREAM.to_owned(),
        max_rounds: COACH_PRODUCTION_MAX_ROUNDS,
        max_tool_calls: COACH_PRODUCTION_MAX_TOOL_CALLS,
        max_output_tokens: COACH_PRODUCTION_MAX_OUTPUT_TOKENS,
        consent_revision: consent.revision,
        dataset_revision,
        calendar_revision,
    })
    .map_err(|error| error.to_string())?;

    let stream_result = run_production_stream(
        ProductionRunParams {
            key,
            conversation_id: conversation_id.clone(),
            model: PRODUCT_MODEL,
            prompt,
            history: window.messages,
            tools,
            max_tokens: COACH_PRODUCTION_MAX_OUTPUT_TOKENS,
            max_rounds: COACH_PRODUCTION_MAX_ROUNDS,
            today,
            timezone,
        },
        sink.clone(),
        cancellation.clone(),
    )
    .await;

    let _ = app.emit(
        "coach-request-state",
        serde_json::json!({ "requestId": request_id }),
    );

    let (assistant_status, text, usage, rounds, error) = match stream_result {
        Ok(outcome) => {
            let usage = outcome.usage;
            (
                MessageStatus::Complete,
                outcome.text,
                usage,
                outcome.rounds,
                None,
            )
        }
        Err(failure) => {
            let status = match failure.error.code {
                CoachErrorCode::Cancelled => MessageStatus::Cancelled,
                _ => MessageStatus::Failed,
            };
            let error = if tool_runtime.revision_conflict() {
                CoachError::new(
                    CoachErrorCode::LocalDataChanged,
                    "Local data changed during this request. Retry to use the latest revision.",
                )
            } else if tool_runtime.limit_exceeded() {
                CoachError::new(
                    CoachErrorCode::ToolLimitExceeded,
                    "This request reached its tool-call limit.",
                )
            } else {
                failure.error
            };
            (
                status,
                failure.text,
                CoachUsage::default(),
                0usize,
                Some(error),
            )
        }
    };

    let mut assistant_message_id = None;
    if !text.is_empty() {
        let categories = assistant_categories(&window.categories, &tool_runtime.used_categories());
        let message = storage
            .append_coach_message(&NewMessage {
                conversation_id: conversation_id.clone(),
                run_id: Some(request_id.clone()),
                role: MessageRole::Assistant,
                status: assistant_status,
                content: text,
                consent_revision: consent.revision,
                categories,
                dataset_revision,
                calendar_revision,
            })
            .map_err(|error| error.to_string())?;
        assistant_message_id = Some(message.id);
    }

    let run_status = match assistant_status {
        MessageStatus::Complete => RunStatus::Finished,
        MessageStatus::Cancelled => RunStatus::Cancelled,
        MessageStatus::Failed | MessageStatus::Interrupted => RunStatus::Failed,
    };
    storage
        .finish_coach_run(&request_id, run_status, Some(rounds), usage, error.as_ref())
        .map_err(|error| error.to_string())?;
    if run_status != RunStatus::Finished {
        let _ = storage.abandon_stale_coach_proposals(&request_id);
    }

    if usage.input_tokens.is_some() || usage.output_tokens.is_some() || usage.total_tokens.is_some()
    {
        sink.emit(CoachEventPayload::Usage { usage })
            .map_err(|error| error.to_string())?;
    }
    match run_status {
        RunStatus::Finished => {
            sink.emit(CoachEventPayload::Finished {
                rounds,
                message_id: assistant_message_id,
            })
            .map_err(|error| error.to_string())?;
        }
        RunStatus::Cancelled => {
            sink.emit(CoachEventPayload::Cancelled)
                .map_err(|error| error.to_string())?;
        }
        _ => {
            sink.emit(CoachEventPayload::Failed {
                error: error.unwrap_or_else(|| {
                    CoachError::new(CoachErrorCode::ProviderProtocol, "Coach request failed")
                }),
            })
            .map_err(|error| error.to_string())?;
        }
    }
    Ok(())
}

struct PreparedCoachRun {
    dataset_revision: i64,
    calendar_revision: i64,
    today: String,
    timezone: String,
    window: ContextWindow,
}

fn prepare_coach_run(
    storage: &LibraryStorage,
    conversation_id: &str,
    request_id: &str,
    prompt: &str,
    consent: &ConsentSnapshot,
) -> Result<PreparedCoachRun, StorageError> {
    // Restore cannot replace the workspace between the history read and registration.
    let guard = storage.mutation_guard()?;
    let dataset_revision = storage.dataset_revision()?;
    let calendar_revision = storage.calendar_revision()?;
    let today = storage.today_local_date()?;
    let timezone = storage.library_timezone()?;
    let replayable = storage.list_replayable_coach_messages(conversation_id, 200)?;
    let window = build_context_window(&replayable, consent);
    storage.begin_coach_run_with_prompt(
        &guard,
        &NewCoachRun {
            id: request_id.to_owned(),
            conversation_id: conversation_id.to_owned(),
            provider: PRODUCT_PROVIDER_ID.to_owned(),
            model: PRODUCT_MODEL.to_owned(),
            consent_revision: consent.revision,
            dataset_revision,
            calendar_revision,
            limits: RunLimits {
                max_rounds: COACH_PRODUCTION_MAX_ROUNDS,
                max_tool_calls: COACH_PRODUCTION_MAX_TOOL_CALLS,
                max_output_tokens: COACH_PRODUCTION_MAX_OUTPUT_TOKENS,
            },
        },
        prompt,
    )?;
    Ok(PreparedCoachRun {
        dataset_revision,
        calendar_revision,
        today,
        timezone,
        window,
    })
}

fn assistant_categories(
    history: &[ConsentCategory],
    tools: &[ConsentCategory],
) -> Vec<ConsentCategory> {
    union_categories(&history.iter().chain(tools).copied().collect::<Vec<_>>())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::coach::records::CoachMessage;

    fn assistant(content: &str, categories: Vec<ConsentCategory>) -> CoachMessage {
        CoachMessage {
            id: "message".into(),
            conversation_id: "conversation".into(),
            run_id: None,
            ordinal: 0,
            role: MessageRole::Assistant,
            status: MessageStatus::Complete,
            content: content.into(),
            consent_revision: 1,
            categories,
            dataset_revision: 0,
            calendar_revision: 0,
            created_at_utc: 0,
        }
    }

    #[test]
    fn run_preparation_uses_restored_history_and_blocks_later_restore() {
        use crate::backup;

        let root = tempfile::tempdir().unwrap();
        let storage = LibraryStorage::open(&root.path().join("library"), "Europe/Madrid").unwrap();
        let conversation = storage.create_coach_conversation(None).unwrap();
        let consent = storage.coach_config().unwrap().consent;
        let mut message = NewMessage {
            conversation_id: conversation.id.clone(),
            run_id: None,
            role: MessageRole::User,
            status: MessageStatus::Complete,
            content: "Retained in snapshot".into(),
            consent_revision: consent.revision,
            categories: vec![],
            dataset_revision: 0,
            calendar_revision: 0,
        };
        storage.append_coach_message(&message).unwrap();
        let snapshot = root.path().join("snapshot");
        backup::create_snapshot(&storage, &snapshot).unwrap();
        message.content = "Removed by restore".into();
        storage.append_coach_message(&message).unwrap();
        backup::restore_snapshot(&storage, &snapshot).unwrap();

        let prepared =
            prepare_coach_run(&storage, &conversation.id, "run", "New prompt", &consent).unwrap();
        let history = &prepared.window.messages;
        assert_eq!(history.len(), 1);
        assert_eq!(history[0].content, "Retained in snapshot");
        assert_eq!(storage.coach_run("run").unwrap().status, RunStatus::Active);
        let messages = storage.list_coach_messages(&conversation.id).unwrap();
        assert_eq!(messages.len(), 2);
        assert_eq!(messages[1].content, "New prompt");
        assert!(backup::restore_snapshot(&storage, &snapshot).is_err());
    }

    #[test]
    fn tool_free_summary_inherits_history_and_is_excluded_after_revocation() {
        let consent = ConsentSnapshot {
            revision: 1,
            enabled: vec![ConsentCategory::Notes, ConsentCategory::ActivityFacts],
        };
        let prior = assistant("My note mentioned sore legs", vec![ConsentCategory::Notes]);
        let window = build_context_window(&[prior], &consent);
        let summary = assistant(
            "You mentioned sore legs",
            assistant_categories(&window.categories, &[]),
        );
        assert_eq!(summary.categories, vec![ConsentCategory::Notes]);
        let second = build_context_window(std::slice::from_ref(&summary), &consent);
        let next = assistant(
            "Summary and activity",
            assistant_categories(
                &second.categories,
                &[ConsentCategory::ActivityFacts, ConsentCategory::Notes],
            ),
        );
        assert_eq!(
            next.categories,
            vec![ConsentCategory::ActivityFacts, ConsentCategory::Notes]
        );
        let revoked = ConsentSnapshot {
            revision: 2,
            enabled: vec![ConsentCategory::ActivityFacts],
        };
        assert!(
            build_context_window(&[next, summary], &revoked)
                .messages
                .is_empty()
        );

        let oversized = assistant(
            &"x".repeat(crate::coach::contract::COACH_MAX_CONTEXT_CHARS + 1),
            vec![ConsentCategory::Notes],
        );
        let bounded = build_context_window(&[oversized], &consent);
        assert_eq!(bounded.omitted_messages, 1);
        assert!(assistant_categories(&bounded.categories, &[]).is_empty());
    }
}

const PRODUCT_PROVIDER_ID: &str = crate::coach::COACH_PROVIDER_ID;

#[tauri::command]
pub fn accept_coach_proposal(
    library: State<'_, LibraryRuntime>,
    proposal_id: String,
    expected_calendar_revision: i64,
) -> Result<crate::planner::CoachProposalApplication, String> {
    let key = format!("coach-proposal:{proposal_id}");
    library
        .storage
        .apply_coach_proposal(&proposal_id, expected_calendar_revision, &key)
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn reject_coach_proposal(
    library: State<'_, LibraryRuntime>,
    proposal_id: String,
) -> Result<(), String> {
    library
        .storage
        .reject_coach_proposal(&proposal_id)
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn undo_coach_proposal(
    library: State<'_, LibraryRuntime>,
    proposal_id: String,
    expected_calendar_revision: i64,
) -> Result<crate::planner::CoachProposalUndoResult, String> {
    let key = format!("undo-coach-proposal:{proposal_id}");
    library
        .storage
        .undo_coach_proposal(&proposal_id, expected_calendar_revision, &key)
        .map_err(|error| error.to_string())
}
