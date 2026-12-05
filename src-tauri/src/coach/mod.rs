use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{collections::HashMap, sync::Mutex};
use tokio_util::sync::CancellationToken;

pub mod context;
pub mod contract;
pub mod proposals;
pub mod provider;
pub mod records;
pub mod tools;

pub use contract::{
    COACH_CONNECT_TIMEOUT_SECONDS, COACH_MAX_CONTEXT_CHARS, COACH_MAX_USER_MESSAGE_CHARS,
    COACH_PRODUCTION_MAX_OUTPUT_TOKENS, COACH_PRODUCTION_MAX_ROUNDS,
    COACH_PRODUCTION_MAX_TOOL_CALLS, COACH_PROVIDER_ID, CoachError, CoachErrorCode,
    CoachEventEnvelope, CoachEventPayload, CoachToolName, CoachUsage, ConsentCategory,
    ConsentSnapshot, EvidenceKind, EvidenceRef, MAX_ACTIVITY_PAGE_SIZE, MAX_ACTIVITY_QUERY_DAYS,
    MAX_METRIC_POINTS, MAX_NOTE_QUERY_CHARS, MAX_NOTE_RESULTS, MAX_PROPOSAL_CHANGES,
    MAX_SCHEDULE_DAYS,
};

pub const OPENCODE_GO_MODEL: &str = "deepseek-v4-flash";
pub const OPENCODE_GO_UPSTREAM: &str = "OpenCode Go";
pub const OPENCODE_GO_BASE_URL: &str = "https://opencode.ai/zen/go/v1";
pub const OPENROUTER_MODEL: &str = "openai/gpt-4o-mini-2024-07-18";
pub const OPENROUTER_UPSTREAM: &str = "OpenAI";
pub const COACH_MODEL: &str = OPENCODE_GO_MODEL;
pub const COACH_UPSTREAM: &str = OPENCODE_GO_UPSTREAM;
pub const COACH_MAX_MODEL_ROUNDS: usize = 5;
pub const COACH_MAX_OUTPUT_TOKENS: u64 = 512;
pub const COACH_REQUEST_TIMEOUT_SECONDS: u64 = 900;
const MAX_PROMPT_CHARS: usize = 8_000;

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Hash, Deserialize, Serialize)]
pub enum CoachProvider {
    #[default]
    #[serde(rename = "opencode-go")]
    OpenCodeGo,
    #[serde(rename = "openrouter")]
    OpenRouter,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CoachProviderApi {
    OpenAiChatCompletions,
    OpenRouter,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct CoachProviderConfig {
    pub model: &'static str,
    pub upstream: &'static str,
    pub api: CoachProviderApi,
    pub base_url: Option<&'static str>,
}

pub fn coach_provider_config(provider: CoachProvider) -> CoachProviderConfig {
    match provider {
        CoachProvider::OpenCodeGo => CoachProviderConfig {
            model: OPENCODE_GO_MODEL,
            upstream: OPENCODE_GO_UPSTREAM,
            api: CoachProviderApi::OpenAiChatCompletions,
            base_url: Some(OPENCODE_GO_BASE_URL),
        },
        CoachProvider::OpenRouter => CoachProviderConfig {
            model: OPENROUTER_MODEL,
            upstream: OPENROUTER_UPSTREAM,
            api: CoachProviderApi::OpenRouter,
            base_url: None,
        },
    }
}

pub fn coach_session_header(
    provider: CoachProvider,
    session_id: &str,
) -> Option<(&'static str, &str)> {
    match provider {
        CoachProvider::OpenCodeGo => Some(("x-opencode-session", session_id)),
        CoachProvider::OpenRouter => None,
    }
}

pub fn coach_routing_params() -> Value {
    json!({
        "provider": {
            "only": [OPENROUTER_UPSTREAM],
            "allow_fallbacks": false,
            "require_parameters": true,
            "data_collection": "deny"
        }
    })
}

#[derive(Default)]
pub struct CoachProbeRuns {
    active: Mutex<HashMap<String, CancellationToken>>,
}

impl CoachProbeRuns {
    pub fn begin(&self, run_id: &str) -> Result<CancellationToken, String> {
        let mut active = self.active.lock().expect("coach run lock poisoned");
        if active.contains_key(run_id) {
            return Err("Coach run identifier is already active".to_owned());
        }
        if !active.is_empty() {
            return Err("Another coach request is already active".to_owned());
        }

        let token = CancellationToken::new();
        active.insert(run_id.to_owned(), token.clone());
        Ok(token)
    }

    pub fn cancel(&self, run_id: &str) -> bool {
        let active = self.active.lock().expect("coach run lock poisoned");
        match active.get(run_id) {
            Some(token) if !token.is_cancelled() => {
                token.cancel();
                true
            }
            _ => false,
        }
    }

    pub fn finish(&self, run_id: &str) {
        self.active
            .lock()
            .expect("coach run lock poisoned")
            .remove(run_id);
    }
}

pub fn validate_prompt(prompt: &str) -> Result<&str, String> {
    let prompt = prompt.trim();
    if prompt.is_empty() {
        return Err("Coach prompt cannot be empty".to_owned());
    }
    if prompt.chars().count() > MAX_PROMPT_CHARS {
        return Err(format!(
            "Coach prompt is limited to {MAX_PROMPT_CHARS} characters"
        ));
    }
    Ok(prompt)
}

#[cfg(test)]
mod run_tests {
    use super::CoachProbeRuns;

    #[test]
    fn run_registry_allows_only_one_application_wide_run() {
        let runs = CoachProbeRuns::default();
        runs.begin("run-a").expect("first run");
        assert!(runs.begin("run-b").is_err());
        runs.finish("run-a");
        assert!(runs.begin("run-b").is_ok());
    }
}
