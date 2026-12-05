use jni::{EnvUnowned, errors::ThrowRuntimeExAndDefault, objects::JObject};

#[unsafe(no_mangle)]
pub extern "system" fn Java_com_frangonf_correplatano_NativePlatform_initialize<'local>(
    mut env: EnvUnowned<'local>,
    _object: JObject<'local>,
    context: JObject<'local>,
) {
    env.with_env(|env| rustls_platform_verifier::android::init_with_env(env, context))
        .resolve::<ThrowRuntimeExAndDefault>();
}
