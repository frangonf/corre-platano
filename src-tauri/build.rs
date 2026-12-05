fn main() {
    println!("cargo:rerun-if-env-changed=CORRE_PLATANO_DEV_OPENCODE_API_KEY");
    tauri_build::build()
}
