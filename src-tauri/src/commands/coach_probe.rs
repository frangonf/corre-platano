use crate::{
    coach::{
        COACH_MAX_MODEL_ROUNDS, COACH_MAX_OUTPUT_TOKENS, COACH_REQUEST_TIMEOUT_SECONDS,
        CoachProbeRuns, CoachProvider, CoachProviderApi, coach_provider_config,
        coach_routing_params, coach_session_header, validate_prompt,
    },
    credentials::load_provider_key,
    platform_credentials::PlatformCredentialVault,
};
use futures_util::StreamExt as _;
use rig_agent::{
    agent::{Agent, AgentBuilder, MultiTurnStreamItem},
    prelude::{AgentClientExt as _, StreamingPrompt},
    tool::{Tool, ToolContext},
};
use rig_core::{
    providers::{openai, openrouter},
    streaming::StreamedAssistantContent,
};
use serde::{Deserialize, Serialize};
use std::convert::Infallible;
use tauri::{State, ipc::Channel};
use tokio_util::sync::CancellationToken;

const SUMMARY_TOOL_NAME: &str = "read_activity_summary";
const SAMPLE_DISTANCE_METERS: u64 = 5_000;
const SAMPLE_DURATION_SECONDS: u64 = 1_800;
const SAMPLE_LAP_COUNT: u8 = 5;

#[derive(Debug, Clone, Serialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum CoachProbeEvent {
    Started {
        model: &'static str,
        upstream: &'static str,
        max_rounds: usize,
    },
    TextDelta {
        text: String,
    },
    ToolExecuted {
        name: &'static str,
        distance_meters: u64,
        duration_seconds: u64,
        lap_count: u8,
    },
    RoundCompleted {
        round: usize,
    },
    Finished {
        rounds: usize,
    },
    Cancelled,
    Failed {
        message: String,
    },
}

#[derive(Clone, Copy)]
struct ActivitySummaryTool;

#[derive(Debug, Deserialize)]
struct ActivitySummaryArgs {}

impl Tool for ActivitySummaryTool {
    const NAME: &'static str = SUMMARY_TOOL_NAME;
    type Error = Infallible;
    type Args = ActivitySummaryArgs;
    type Output = String;

    fn description(&self) -> String {
        "Read the synthetic activity probe summary. Call this before answering.".to_owned()
    }

    fn parameters(&self) -> serde_json::Value {
        serde_json::json!({
            "type": "object",
            "properties": {},
            "required": []
        })
    }

    async fn call(
        &self,
        _context: &mut ToolContext,
        _args: Self::Args,
    ) -> Result<Self::Output, Self::Error> {
        Ok(format!(
            "Synthetic activity: distance {SAMPLE_DISTANCE_METERS} m, duration {SAMPLE_DURATION_SECONDS} s, laps {SAMPLE_LAP_COUNT}."
        ))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn probe_summary_uses_invented_activity_data() {
        let result = ActivitySummaryTool
            .call(&mut ToolContext::new(), ActivitySummaryArgs {})
            .await
            .expect("the probe tool cannot fail");
        assert_eq!(
            result,
            "Synthetic activity: distance 5000 m, duration 1800 s, laps 5."
        );
    }
}

fn send(events: &Channel<CoachProbeEvent>, event: CoachProbeEvent) -> Result<(), String> {
    events
        .send(event)
        .map_err(|error| format!("Coach event channel failed: {error}"))
}

fn build_agent(builder: AgentBuilder, additional_params: Option<serde_json::Value>) -> Agent {
    let builder = builder
        .preamble(
            "You are a concise running coach. Always call read_activity_summary once, use its result, and answer in metric units. This S0 probe must not mutate data.",
        )
        .tool(ActivitySummaryTool)
        .max_tokens(COACH_MAX_OUTPUT_TOKENS)
        .default_max_turns(COACH_MAX_MODEL_ROUNDS);
    match additional_params {
        Some(params) => builder.additional_params(params).build(),
        None => builder.build(),
    }
}

async fn stream_probe(
    agent: &Agent,
    prompt: &str,
    events: &Channel<CoachProbeEvent>,
    cancellation: CancellationToken,
) -> Result<(), String> {
    let mut stream = agent
        .stream_prompt(prompt)
        .max_turns(COACH_MAX_MODEL_ROUNDS)
        .await;
    let mut rounds = 0;

    loop {
        let item = tokio::select! {
            biased;
            () = cancellation.cancelled() => {
                send(events, CoachProbeEvent::Cancelled)?;
                return Ok(());
            }
            item = stream.next() => item,
        };

        let Some(item) = item else { break };
        match item.map_err(|error| format!("Rig stream failed: {error}"))? {
            MultiTurnStreamItem::StreamAssistantItem(StreamedAssistantContent::Text(text)) => {
                send(events, CoachProbeEvent::TextDelta { text: text.text })?;
            }
            MultiTurnStreamItem::ToolExecutionCommitted { tool_call, .. }
                if tool_call.function.name == SUMMARY_TOOL_NAME =>
            {
                send(
                    events,
                    CoachProbeEvent::ToolExecuted {
                        name: SUMMARY_TOOL_NAME,
                        distance_meters: SAMPLE_DISTANCE_METERS,
                        duration_seconds: SAMPLE_DURATION_SECONDS,
                        lap_count: SAMPLE_LAP_COUNT,
                    },
                )?;
            }
            MultiTurnStreamItem::CompletionCall(_) => {
                rounds += 1;
                send(events, CoachProbeEvent::RoundCompleted { round: rounds })?;
            }
            _ => {}
        }
    }

    send(events, CoachProbeEvent::Finished { rounds })
}

async fn execute_probe(
    provider: CoachProvider,
    run_id: &str,
    prompt: &str,
    events: &Channel<CoachProbeEvent>,
    cancellation: CancellationToken,
) -> Result<(), String> {
    let config = coach_provider_config(provider);
    let key = load_provider_key(&PlatformCredentialVault, provider)?;
    let http_client = reqwest::Client::builder()
        .connect_timeout(std::time::Duration::from_secs(10))
        .timeout(std::time::Duration::from_secs(
            COACH_REQUEST_TIMEOUT_SECONDS,
        ))
        .build()
        .map_err(|error| format!("{} HTTP client setup failed: {error}", config.upstream))?;

    let agent = match config.api {
        CoachProviderApi::OpenRouter => {
            let client = openrouter::Client::builder()
                .api_key(key)
                .http_client(http_client)
                .build()
                .map_err(|error| format!("{} client setup failed: {error}", config.upstream))?;
            build_agent(client.agent(config.model), Some(coach_routing_params()))
        }
        CoachProviderApi::OpenAiChatCompletions => {
            let base_url = config
                .base_url
                .ok_or_else(|| format!("{} base URL is missing", config.upstream))?;
            let mut headers = reqwest::header::HeaderMap::new();
            if let Some((name, value)) = coach_session_header(provider, run_id) {
                let value = reqwest::header::HeaderValue::from_str(value)
                    .map_err(|error| format!("Coach session identifier is invalid: {error}"))?;
                headers.insert(reqwest::header::HeaderName::from_static(name), value);
            }
            let client = openai::Client::builder()
                .api_key(key)
                .base_url(base_url)
                .http_headers(headers)
                .http_client(http_client)
                .build()
                .map_err(|error| format!("{} client setup failed: {error}", config.upstream))?
                .completions_api();
            build_agent(client.agent(config.model), None)
        }
    };

    send(
        events,
        CoachProbeEvent::Started {
            model: config.model,
            upstream: config.upstream,
            max_rounds: COACH_MAX_MODEL_ROUNDS,
        },
    )?;
    stream_probe(&agent, prompt, events, cancellation).await
}

#[tauri::command]
pub async fn start_coach_probe(
    provider: CoachProvider,
    run_id: String,
    prompt: String,
    events: Channel<CoachProbeEvent>,
    runs: State<'_, CoachProbeRuns>,
) -> Result<(), String> {
    let prompt = validate_prompt(&prompt)?.to_owned();
    let cancellation = runs.begin(&run_id)?;
    let result = execute_probe(provider, &run_id, &prompt, &events, cancellation.clone()).await;
    runs.finish(&run_id);

    if let Err(message) = result {
        if cancellation.is_cancelled() {
            send(&events, CoachProbeEvent::Cancelled)?;
        } else {
            send(&events, CoachProbeEvent::Failed { message })?;
        }
    }
    Ok(())
}

#[tauri::command]
pub fn cancel_coach_probe(run_id: String, runs: State<'_, CoachProbeRuns>) -> bool {
    runs.cancel(&run_id)
}
