use corre_platano_lib::app_info;

#[test]
fn exposes_stable_application_identity() {
    let info = app_info();

    assert_eq!(info.name, "CorrePlatano");
    assert_eq!(info.focus, "running-and-walking");
    assert_eq!(info.import_format, "FIT");
    assert!(info.local_first);
}
