use nsh_core::{JsonValue, prelude::*};

mod api;
use api::{settings, tools};

#[native_module("nook-native")]
fn native(registry: &mut Registry) {
    registry.module::<Mac>();
}

async fn work<T: Send + 'static>(
    operation: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    blocking(operation).await.map_err(|err| err.to_string())?
}

/// Nook's macOS settings and tools.
#[module]
pub struct Mac;

#[module]
impl Mac {
    /// Reads setting values and conflict tokens for a preference group.
    pub async fn read_settings(group: String) -> Result<JsonValue, String> {
        work(move || settings::read(&group)).await
    }

    /// Validates a batch and returns the domains, keys, values and refresh target.
    pub async fn preview_changes(group: String, edits: JsonValue) -> Result<JsonValue, String> {
        work(move || settings::preview(&group, edits)).await
    }

    /// Applies or restores a batch with per-key conflict and result reporting.
    pub async fn apply_changes(
        group: String,
        edits: JsonValue,
        refresh: bool,
    ) -> Result<JsonValue, String> {
        work(move || settings::execute(&group, edits, refresh)).await
    }

    /// Refreshes the process for a saved preference group.
    pub async fn refresh_settings(group: String) -> Result<(), String> {
        work(move || settings::refresh(&group)).await
    }

    /// Opens a native picker for an app bundle or directory.
    pub async fn choose_path(directory: bool) -> Result<Option<String>, String> {
        run_on_main_thread(move || tools::choose_path(directory))
            .await
            .map_err(|err| err.to_string())?
    }
}
