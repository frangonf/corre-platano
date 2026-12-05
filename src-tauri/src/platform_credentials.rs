use crate::{
    coach::CoachProvider,
    credentials::{CredentialVault, VaultError},
};
use keyring_core::{Entry, Error};
use std::sync::OnceLock;

const SERVICE: &str = "com.frangonf.corre-platano";
const OPENROUTER_ACCOUNT: &str = "openrouter-api-key";
const OPENCODE_GO_ACCOUNT: &str = "opencode-go-api-key";
static STORE_INITIALIZED: OnceLock<Result<(), String>> = OnceLock::new();

#[derive(Debug, Default, Clone, Copy)]
pub struct PlatformCredentialVault;

fn initialize_store() -> Result<(), String> {
    STORE_INITIALIZED
        .get_or_init(|| {
            #[cfg(target_os = "android")]
            let store = android_native_keyring_store::Store::new();
            #[cfg(target_os = "linux")]
            let store = zbus_secret_service_keyring_store::Store::new();
            #[cfg(target_os = "macos")]
            let store = apple_native_keyring_store::keychain::Store::new();
            #[cfg(target_os = "ios")]
            let store = apple_native_keyring_store::protected::Store::new();
            #[cfg(target_os = "windows")]
            let store = windows_native_keyring_store::Store::new();
            #[cfg(not(any(
                target_os = "android",
                target_os = "ios",
                target_os = "linux",
                target_os = "macos",
                target_os = "windows"
            )))]
            return Err("platform credential storage is unsupported".to_owned());

            store
                .map(|store| keyring_core::set_default_store(store))
                .map_err(|error| error.to_string())
        })
        .clone()
}

fn provider_account(provider: CoachProvider) -> &'static str {
    match provider {
        CoachProvider::OpenCodeGo => OPENCODE_GO_ACCOUNT,
        CoachProvider::OpenRouter => OPENROUTER_ACCOUNT,
    }
}

fn provider_entry(provider: CoachProvider) -> Result<Entry, VaultError> {
    initialize_store().map_err(VaultError::Backend)?;
    Entry::new(SERVICE, provider_account(provider)).map_err(map_error)
}

fn map_error(error: Error) -> VaultError {
    match error {
        Error::NoEntry => VaultError::Missing,
        other => VaultError::Backend(other.to_string()),
    }
}

impl CredentialVault for PlatformCredentialVault {
    fn set(&self, provider: CoachProvider, value: &str) -> Result<(), VaultError> {
        provider_entry(provider)?
            .set_password(value)
            .map_err(map_error)
    }

    fn get(&self, provider: CoachProvider) -> Result<String, VaultError> {
        provider_entry(provider)?.get_password().map_err(map_error)
    }

    fn delete(&self, provider: CoachProvider) -> Result<(), VaultError> {
        provider_entry(provider)?
            .delete_credential()
            .map_err(map_error)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn preserves_the_openrouter_account_and_isolates_opencode_go() {
        assert_eq!(
            provider_account(CoachProvider::OpenRouter),
            "openrouter-api-key"
        );
        assert_eq!(
            provider_account(CoachProvider::OpenCodeGo),
            "opencode-go-api-key"
        );
    }
}
