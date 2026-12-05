use crate::coach::CoachProvider;
use serde::Serialize;

const MAX_PROVIDER_KEY_BYTES: usize = 512;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum VaultError {
    Missing,
    Backend(String),
}

pub trait CredentialVault: Send + Sync {
    fn set(&self, provider: CoachProvider, value: &str) -> Result<(), VaultError>;
    fn get(&self, provider: CoachProvider) -> Result<String, VaultError>;
    fn delete(&self, provider: CoachProvider) -> Result<(), VaultError>;
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CredentialStatus {
    pub configured: bool,
}

fn provider_name(provider: CoachProvider) -> &'static str {
    match provider {
        CoachProvider::OpenCodeGo => "OpenCode Go",
        CoachProvider::OpenRouter => "OpenRouter",
    }
}

fn backend_error(error: VaultError) -> String {
    match error {
        VaultError::Missing => "Secure credential is missing".to_owned(),
        VaultError::Backend(message) => format!("Secure storage failed: {message}"),
    }
}

pub fn save_provider_key(
    vault: &dyn CredentialVault,
    provider: CoachProvider,
    key: &str,
) -> Result<CredentialStatus, String> {
    let key = key.trim();
    if key.is_empty() {
        return Err(format!("{} key cannot be empty", provider_name(provider)));
    }
    if key.len() > MAX_PROVIDER_KEY_BYTES {
        return Err(format!("{} key is too long", provider_name(provider)));
    }

    vault.set(provider, key).map_err(backend_error)?;
    Ok(CredentialStatus { configured: true })
}

pub fn provider_key_status(
    vault: &dyn CredentialVault,
    provider: CoachProvider,
) -> Result<CredentialStatus, String> {
    match vault.get(provider) {
        Ok(_) => Ok(CredentialStatus { configured: true }),
        Err(VaultError::Missing) => Ok(CredentialStatus { configured: false }),
        Err(error) => Err(backend_error(error)),
    }
}

pub fn provider_key_status_with_default(
    vault: &dyn CredentialVault,
    provider: CoachProvider,
    default_open_code_go_key: Option<&str>,
) -> Result<CredentialStatus, String> {
    let status = provider_key_status(vault, provider)?;
    if status.configured || provider != CoachProvider::OpenCodeGo {
        return Ok(status);
    }

    match default_open_code_go_key.filter(|key| !key.trim().is_empty()) {
        Some(key) => save_provider_key(vault, provider, key),
        None => Ok(status),
    }
}

pub fn delete_provider_key(
    vault: &dyn CredentialVault,
    provider: CoachProvider,
) -> Result<CredentialStatus, String> {
    match vault.delete(provider) {
        Ok(()) | Err(VaultError::Missing) => Ok(CredentialStatus { configured: false }),
        Err(error) => Err(backend_error(error)),
    }
}

pub(crate) fn load_provider_key(
    vault: &dyn CredentialVault,
    provider: CoachProvider,
) -> Result<String, String> {
    vault.get(provider).map_err(backend_error)
}
