use std::sync::Mutex;

#[derive(Default)]
pub struct OpenedFitUrls(Mutex<Vec<String>>);

impl OpenedFitUrls {
    pub fn push(&self, urls: impl IntoIterator<Item = String>) {
        let mut pending = self
            .0
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        for url in urls {
            if !pending.contains(&url) {
                pending.push(url);
            }
        }
    }

    pub fn drain(&self) -> Vec<String> {
        let mut pending = self
            .0
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        std::mem::take(&mut *pending)
    }
}

#[tauri::command]
pub fn take_opened_fit_urls(state: tauri::State<'_, OpenedFitUrls>) -> Vec<String> {
    state.drain()
}
