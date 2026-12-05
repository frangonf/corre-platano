use corre_platano_lib::commands::opened_files::OpenedFitUrls;

#[test]
fn drains_cold_or_warm_opened_urls_exactly_once() {
    let inbox = OpenedFitUrls::default();
    inbox.push([
        "content://provider/activity.fit".to_string(),
        "content://provider/activity.fit".to_string(),
        "file:///tmp/second.fit".to_string(),
    ]);

    assert_eq!(
        inbox.drain(),
        vec![
            "content://provider/activity.fit".to_string(),
            "file:///tmp/second.fit".to_string(),
        ]
    );
    assert!(inbox.drain().is_empty());
}
