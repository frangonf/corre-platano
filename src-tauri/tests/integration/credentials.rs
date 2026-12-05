use corre_platano_lib::{
    coach::CoachProvider,
    credentials::{
        CredentialStatus, CredentialVault, VaultError, delete_provider_key, provider_key_status,
        provider_key_status_with_default, save_provider_key,
    },
};
use std::{collections::HashMap, sync::Mutex};

#[derive(Default)]
struct MemoryVault {
    values: Mutex<HashMap<CoachProvider, String>>,
}

impl CredentialVault for MemoryVault {
    fn set(&self, provider: CoachProvider, value: &str) -> Result<(), VaultError> {
        self.values
            .lock()
            .expect("vault lock")
            .insert(provider, value.to_owned());
        Ok(())
    }

    fn get(&self, provider: CoachProvider) -> Result<String, VaultError> {
        self.values
            .lock()
            .expect("vault lock")
            .get(&provider)
            .cloned()
            .ok_or(VaultError::Missing)
    }

    fn delete(&self, provider: CoachProvider) -> Result<(), VaultError> {
        self.values.lock().expect("vault lock").remove(&provider);
        Ok(())
    }
}

#[test]
fn stores_only_a_trimmed_non_empty_key_and_reports_presence() {
    let vault = MemoryVault::default();

    let status = save_provider_key(&vault, CoachProvider::OpenRouter, "  sk-or-v1-probe  ")
        .expect("save key");

    assert_eq!(status, CredentialStatus { configured: true });
    assert_eq!(
        vault.get(CoachProvider::OpenRouter).expect("stored key"),
        "sk-or-v1-probe"
    );
    assert_eq!(
        provider_key_status(&vault, CoachProvider::OpenRouter).expect("key status"),
        CredentialStatus { configured: true }
    );
}

#[test]
fn seeds_a_missing_opencode_go_key_from_the_development_default() {
    let vault = MemoryVault::default();

    let status = provider_key_status_with_default(
        &vault,
        CoachProvider::OpenCodeGo,
        Some("  scoped-development-key  "),
    )
    .expect("key status");

    assert_eq!(status, CredentialStatus { configured: true });
    assert_eq!(
        vault.get(CoachProvider::OpenCodeGo).expect("stored key"),
        "scoped-development-key"
    );
}

#[test]
fn preserves_an_existing_opencode_go_key_in_probe_builds() {
    let vault = MemoryVault::default();
    save_provider_key(&vault, CoachProvider::OpenCodeGo, "owner-key").unwrap();

    let status = provider_key_status_with_default(
        &vault,
        CoachProvider::OpenCodeGo,
        Some("scoped-development-key"),
    )
    .expect("key status");

    assert_eq!(status, CredentialStatus { configured: true });
    assert_eq!(
        vault.get(CoachProvider::OpenCodeGo).expect("stored key"),
        "owner-key"
    );
}

#[test]
fn never_applies_the_opencode_default_to_openrouter() {
    let vault = MemoryVault::default();

    let status = provider_key_status_with_default(
        &vault,
        CoachProvider::OpenRouter,
        Some("scoped-development-key"),
    )
    .expect("key status");

    assert_eq!(status, CredentialStatus { configured: false });
    assert_eq!(
        vault.get(CoachProvider::OpenRouter),
        Err(VaultError::Missing)
    );
}

#[test]
fn ignores_an_empty_development_default() {
    let vault = MemoryVault::default();

    let status = provider_key_status_with_default(&vault, CoachProvider::OpenCodeGo, Some("   "))
        .expect("key status");

    assert_eq!(status, CredentialStatus { configured: false });
    assert_eq!(
        vault.get(CoachProvider::OpenCodeGo),
        Err(VaultError::Missing)
    );
}

#[test]
fn keeps_provider_credentials_isolated() {
    let vault = MemoryVault::default();
    save_provider_key(&vault, CoachProvider::OpenRouter, "openrouter-secret").unwrap();
    save_provider_key(&vault, CoachProvider::OpenCodeGo, "opencode-secret").unwrap();

    delete_provider_key(&vault, CoachProvider::OpenCodeGo).unwrap();

    assert_eq!(
        provider_key_status(&vault, CoachProvider::OpenCodeGo).unwrap(),
        CredentialStatus { configured: false }
    );
    assert_eq!(
        vault.get(CoachProvider::OpenRouter).unwrap(),
        "openrouter-secret"
    );
}

#[test]
fn rejects_an_empty_key_without_touching_secure_storage() {
    let vault = MemoryVault::default();

    let error = save_provider_key(&vault, CoachProvider::OpenCodeGo, "   ")
        .expect_err("empty key must fail");

    assert_eq!(error, "OpenCode Go key cannot be empty");
    assert_eq!(
        vault.get(CoachProvider::OpenCodeGo),
        Err(VaultError::Missing)
    );
}

#[test]
fn deleting_a_missing_key_is_idempotent() {
    let vault = MemoryVault::default();

    let status =
        delete_provider_key(&vault, CoachProvider::OpenCodeGo).expect("delete missing key");

    assert_eq!(status, CredentialStatus { configured: false });
}
