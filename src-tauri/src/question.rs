//! Explicit single questions. No storage, conversation context, tools or calendar access.
use crate::{
    coach::{CoachProbeRuns, CoachProvider, OPENROUTER_MODEL, coach_routing_params},
    credentials::load_provider_key,
    platform_credentials::PlatformCredentialVault,
};
use reqwest::{Client, RequestBuilder};
use serde_json::{Value, json};
use std::time::Duration;
use zeroize::Zeroizing;
const OLLAMA: &str = "http://127.0.0.1:11434/api/chat";
const SHOW: &str = "http://127.0.0.1:11434/api/show";
const LLAMA: &str = "http://127.0.0.1:8080/v1/chat/completions";
const ROUTER: &str = "https://openrouter.ai/api/v1/chat/completions";
const FAILURE: &str = "Could not complete the request";
const LIMIT: usize = 512 * 1024;
#[derive(Clone, Copy, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Engine {
    Ollama,
    LlamaCpp,
    OpenRouter,
}

fn client() -> Result<Client, &'static str> {
    Client::builder()
        .connect_timeout(Duration::from_secs(8))
        .timeout(Duration::from_secs(120))
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|_| FAILURE)
}
fn local_model(model: &str) -> bool {
    !model.is_empty()
        && model.len() <= 120
        && model
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"._-:/".contains(&c))
        && !model.contains("..")
        && !model.contains("//")
        && !model.to_ascii_lowercase().contains("cloud")
}
fn parameters(engine: Engine, model: &str, question: &str) -> Result<Value, &'static str> {
    if question.trim().is_empty() || question.chars().count() > 4000 {
        return Err(FAILURE);
    }
    let mut body = json!({"stream":false,"messages":[{"role":"user","content":question}]});
    match engine {
        Engine::OpenRouter => {
            body["model"] = json!(OPENROUTER_MODEL);
            body["provider"] = coach_routing_params()["provider"].take();
            body["max_tokens"] = json!(512);
        }
        Engine::Ollama => {
            if !local_model(model) {
                return Err(FAILURE);
            }
            body["model"] = json!(model);
            body["options"] = json!({"num_predict":512});
        }
        Engine::LlamaCpp => body["max_tokens"] = json!(512),
    }
    Ok(body)
}
async fn post(request: RequestBuilder, body: Value) -> Result<Value, &'static str> {
    let mut response = request
        .header("content-type", "application/json")
        .body(body.to_string())
        .send()
        .await
        .map_err(|_| FAILURE)?;
    if !response.status().is_success()
        || response
            .content_length()
            .is_some_and(|len| len > LIMIT as u64)
    {
        return Err(FAILURE);
    }
    let mut raw = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| FAILURE)? {
        if raw.len() + chunk.len() > LIMIT {
            return Err(FAILURE);
        }
        raw.extend_from_slice(&chunk)
    }
    serde_json::from_slice(&raw).map_err(|_| FAILURE)
}
fn installed(info: &Value) -> bool {
    info.get("remote_model").is_none()
        && info.get("remote_host").is_none()
        && info["model_info"].is_object()
        && info["details"]["format"].as_str() == Some("gguf")
}
fn answer(engine: Engine, value: &Value) -> Result<String, &'static str> {
    let location = match engine {
        Engine::Ollama => "/message/content",
        _ => "/choices/0/message/content",
    };
    value
        .pointer(location)
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|text| !text.is_empty() && text.len() <= 32768)
        .map(str::to_owned)
        .ok_or(FAILURE)
}
async fn ask(engine: Engine, model: &str, question: &str) -> Result<String, &'static str> {
    let body = parameters(engine, model, question)?;
    let http = client()?;
    let request = match engine {
        Engine::Ollama => {
            if !installed(&post(http.post(SHOW), json!({"model":model})).await?) {
                return Err(FAILURE);
            }
            http.post(OLLAMA)
        }
        Engine::LlamaCpp => http.post(LLAMA),
        Engine::OpenRouter => {
            let key = Zeroizing::new(
                load_provider_key(&PlatformCredentialVault, CoachProvider::OpenRouter)
                    .map_err(|_| FAILURE)?,
            );
            http.post(ROUTER).bearer_auth(key.as_str())
        }
    };
    answer(engine, &post(request, body).await?)
}

#[tauri::command]
pub async fn ask_once(
    runs: tauri::State<'_, CoachProbeRuns>,
    request_id: String,
    engine: Engine,
    model: String,
    question: String,
) -> Result<String, String> {
    if request_id.len() > 80 || request_id.is_empty() {
        return Err(FAILURE.into());
    }
    let id = format!("once-{request_id}");
    let cancellation = runs.begin(&id)?;
    let result = tokio::select! {biased;
    ()=cancellation.cancelled()=>Err(FAILURE),
    answer=ask(engine,model.trim(),question.trim())=>answer
    };
    runs.finish(&id);
    result.map_err(str::to_owned)
}

#[tauri::command]
pub fn stop_question(runs: tauri::State<'_, CoachProbeRuns>, request_id: String) -> bool {
    runs.cancel(&format!("once-{request_id}"))
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn explicit_questions_only_and_no_cloud_aliases() {
        for model in [
            "",
            "qwen:cloud",
            "remote-cloud:7b",
            "../../x",
            "vendor/name:Cloud",
        ] {
            assert!(parameters(Engine::Ollama, model, "question").is_err())
        }
        let body = parameters(Engine::Ollama, "qwen3:4b", "Hello").unwrap();
        assert_eq!(body["messages"], json!([{"role":"user","content":"Hello"}]));
        assert!(body.get("tools").is_none());
        assert!(!installed(
            &json!({"model_info":{},"details":{"format":"gguf"},"remote_model":"private"})
        ));
        assert!(installed(
            &json!({"model_info":{},"details":{"format":"gguf"}})
        ));
        let hosted = parameters(Engine::OpenRouter, "untrusted", "question").unwrap();
        assert_eq!(hosted["provider"]["allow_fallbacks"], false);
        assert_eq!(hosted["provider"]["only"], json!(["OpenAI"]));
        assert_eq!(hosted["model"], OPENROUTER_MODEL);
        assert!(parameters(Engine::LlamaCpp, "", &"q".repeat(4001)).is_err());
        assert_eq!(
            answer(
                Engine::LlamaCpp,
                &json!({"choices":[{"message":{"content":"yes"}}]})
            )
            .unwrap(),
            "yes"
        )
    }
    #[tokio::test]
    #[ignore = "requires a trusted local llama.cpp server on port 8080"]
    async fn local_llama_smoke() {
        let reply = ask(Engine::LlamaCpp, "", "Name one color in a single word.")
            .await
            .unwrap();
        assert!(!reply.is_empty());
    }

    #[tokio::test]
    async fn local_transport_is_bounded_and_refuses_redirects() {
        use std::{
            io::{Read, Write},
            net::TcpListener,
        };
        for (status, payload, success) in [
            (
                "200 OK",
                r#"{"message":{"content":"local answer"}}"#.to_owned(),
                true,
            ),
            ("307 Temporary Redirect", "".into(), false),
            ("200 OK", "a".repeat(LIMIT + 1), false),
        ] {
            let listener = TcpListener::bind("127.0.0.1:0").unwrap();
            let url = format!("http://{}/api/chat", listener.local_addr().unwrap());
            let server = std::thread::spawn(move || {
                let (mut socket, _) = listener.accept().unwrap();
                socket
                    .set_read_timeout(Some(Duration::from_secs(4)))
                    .unwrap();
                let mut request = Vec::new();
                let mut buf = [0; 512];
                while !request.windows(4).any(|s| s == b"\r\n\r\n") {
                    let n = socket.read(&mut buf).unwrap();
                    assert!(n > 0);
                    request.extend_from_slice(&buf[..n]);
                }
                assert!(
                    !String::from_utf8_lossy(&request)
                        .to_lowercase()
                        .contains("authorization:")
                );
                let _ = write!(
                    socket,
                    "HTTP/1.1 {status}\r\nLocation: /other\r\nConnection: close\r\nContent-Length: {}\r\n\r\n{payload}",
                    payload.len()
                );
            });
            let response = post(
                client().unwrap().post(url),
                parameters(Engine::Ollama, "tiny", "hi").unwrap(),
            )
            .await
            .and_then(|v| answer(Engine::Ollama, &v));
            if success {
                assert_eq!(response.unwrap(), "local answer")
            } else {
                assert_eq!(response.unwrap_err(), FAILURE)
            }
            server.join().unwrap();
        }
    }
}
