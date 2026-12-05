use crate::{
    coach::CoachProvider,
    credentials::{
        CredentialStatus, delete_provider_key, provider_key_status_with_default, save_provider_key,
    },
    platform_credentials::PlatformCredentialVault,
};

#[tauri::command]
pub fn set_coach_provider_key(
    provider: CoachProvider,
    key: String,
) -> Result<CredentialStatus, String> {
    save_provider_key(&PlatformCredentialVault, provider, &key)
}

#[cfg(debug_assertions)]
pub(crate) fn development_open_code_go_key() -> Option<&'static str> {
    option_env!("CORRE_PLATANO_DEV_OPENCODE_API_KEY")
}

#[cfg(not(debug_assertions))]
pub(crate) fn development_open_code_go_key() -> Option<&'static str> {
    None
}

#[tauri::command]
pub fn coach_provider_key_status(provider: CoachProvider) -> Result<CredentialStatus, String> {
    provider_key_status_with_default(
        &PlatformCredentialVault,
        provider,
        development_open_code_go_key(),
    )
}

#[tauri::command]
pub fn delete_coach_provider_key(provider: CoachProvider) -> Result<CredentialStatus, String> {
    delete_provider_key(&PlatformCredentialVault, provider)
}
