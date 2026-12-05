use corre_platano_lib::coach::{
    COACH_MAX_MODEL_ROUNDS, COACH_MODEL, COACH_REQUEST_TIMEOUT_SECONDS, COACH_UPSTREAM,
    CoachProbeRuns, CoachProvider, CoachProviderApi, coach_provider_config, coach_routing_params,
    coach_session_header, validate_prompt,
};
use serde_json::json;

#[test]
fn defaults_to_opencode_go_with_deepseek_v4_flash() {
    assert_eq!(COACH_MODEL, "deepseek-v4-flash");
    assert_eq!(COACH_UPSTREAM, "OpenCode Go");
    assert_eq!(COACH_MAX_MODEL_ROUNDS, 5);
    assert_eq!(COACH_REQUEST_TIMEOUT_SECONDS, 900);
}

#[test]
fn exposes_both_pinned_provider_configs() {
    let opencode = coach_provider_config(CoachProvider::OpenCodeGo);
    assert_eq!(CoachProvider::default(), CoachProvider::OpenCodeGo);
    assert_eq!(opencode.model, "deepseek-v4-flash");
    assert_eq!(opencode.upstream, "OpenCode Go");
    assert_eq!(opencode.api, CoachProviderApi::OpenAiChatCompletions);
    assert_eq!(opencode.base_url, Some("https://opencode.ai/zen/go/v1"));

    let openrouter = coach_provider_config(CoachProvider::OpenRouter);
    assert_eq!(openrouter.model, "openai/gpt-4o-mini-2024-07-18");
    assert_eq!(openrouter.upstream, "OpenAI");
    assert_eq!(openrouter.api, CoachProviderApi::OpenRouter);
    assert_eq!(openrouter.base_url, None);
}

#[test]
fn uses_stable_provider_ids_at_the_tauri_boundary() {
    assert_eq!(
        serde_json::from_str::<CoachProvider>(r#""opencode-go""#).unwrap(),
        CoachProvider::OpenCodeGo
    );
    assert_eq!(
        serde_json::to_string(&CoachProvider::OpenRouter).unwrap(),
        r#""openrouter""#
    );
}

#[test]
fn adds_opencode_session_affinity_only_for_opencode_go() {
    assert_eq!(
        coach_session_header(CoachProvider::OpenCodeGo, "run-1"),
        Some(("x-opencode-session", "run-1"))
    );
    assert_eq!(
        coach_session_header(CoachProvider::OpenRouter, "run-1"),
        None
    );
}

#[test]
fn preserves_openrouter_routing_without_fallbacks() {
    assert_eq!(
        coach_routing_params(),
        json!({
            "provider": {
                "only": ["OpenAI"],
                "allow_fallbacks": false,
                "require_parameters": true,
                "data_collection": "deny"
            }
        })
    );
}

#[test]
fn bounds_user_prompts_before_network_execution() {
    assert_eq!(
        validate_prompt("  Summarize my run.  ").unwrap(),
        "Summarize my run."
    );
    assert_eq!(
        validate_prompt("  ").unwrap_err(),
        "Coach prompt cannot be empty"
    );
    assert_eq!(
        validate_prompt(&"x".repeat(8_001)).unwrap_err(),
        "Coach prompt is limited to 8000 characters"
    );
}

#[test]
fn cancellation_targets_only_the_active_run() {
    let runs = CoachProbeRuns::default();
    let token = runs.begin("probe-1").expect("unique run");

    assert!(runs.cancel("probe-1"));
    assert!(token.is_cancelled());
    assert!(!runs.cancel("probe-1"));
    runs.finish("probe-1");
    assert!(!runs.cancel("probe-1"));
}
