use nsh_core::prelude::*;

mod api;
#[cfg(target_os = "macos")]
mod macos_cleaning;
#[cfg(target_os = "macos")]
mod macos_hid;
#[cfg(target_os = "macos")]
mod macos_sensors;
#[cfg(target_os = "macos")]
mod macos_switch;
#[cfg(target_os = "macos")]
mod macos_theme;
#[cfg(target_os = "macos")]
mod macos_toolbar;

#[native_components(macos)]
fn macos_components(components: &nsh_platform_macos::Components) {
    macos_switch::register(components);
    macos_theme::register(components);
    macos_toolbar::register(components);
}

use api::{
    boot,
    entity::{
        AccentColorInfo, AppDataLocation, AppDetails, BootAction, BootOptions, ChangeOutcome,
        ChangePlan, CleaningStart, ExtractedIcon, FolderId, FolderInfo, IndicatorStatus,
        LegacyPreferences, MenuBarSpacingStatus, ReleaseInfo, ScrollEdgeApp, ScrollEdgePreferences,
        ScrollEdgeStyle, SensorSnapshot, SettingEdit, SettingField, SettingGroup, SpacingChoice,
        SpacingHostValues, SystemInfo, TccService,
    },
    menu_spacing, settings, system, tools, updater,
};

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
    /// Reads both global scroll edge overrides. Returns null on systems older than macOS 27.
    pub async fn scroll_edge_preferences() -> Result<Option<ScrollEdgePreferences>, String> {
        #[cfg(target_os = "macos")]
        return work(api::appearance::read).await;
        #[cfg(not(target_os = "macos"))]
        Ok(None)
    }

    /// Resolves the selected app bundle and reads its own scroll edge overrides.
    pub async fn scroll_edge_app(path: String) -> Result<ScrollEdgeApp, String> {
        #[cfg(target_os = "macos")]
        return work(move || api::appearance::read_app(&path)).await;
        #[cfg(not(target_os = "macos"))]
        {
            let _ = path;
            Err("Scroll edge preferences require macOS 27 or later".into())
        }
    }

    /// Formats the equivalent terminal commands for the stored global or app preferences.
    pub fn scroll_edge_commands(
        bundle_id: Option<String>,
        preferences: ScrollEdgePreferences,
    ) -> Result<String, String> {
        #[cfg(target_os = "macos")]
        return api::appearance::commands(bundle_id.as_deref(), preferences);
        #[cfg(not(target_os = "macos"))]
        {
            let _ = (bundle_id, preferences);
            Ok(String::new())
        }
    }

    /// Applies and verifies a scroll edge style globally or for an app. Pass null for the style to clear the overrides.
    pub async fn set_scroll_edge_style(
        bundle_id: Option<String>,
        expected: ScrollEdgePreferences,
        style: Option<ScrollEdgeStyle>,
    ) -> Result<ScrollEdgePreferences, String> {
        #[cfg(target_os = "macos")]
        return work(move || api::appearance::apply(bundle_id.as_deref(), expected, style)).await;
        #[cfg(not(target_os = "macos"))]
        {
            let _ = (bundle_id, expected, style);
            Err("Scroll edge preferences require macOS 27 or later".into())
        }
    }

    /// Reads setting values and conflict tokens for a preference group.
    pub async fn read_settings(group: SettingGroup) -> Result<Vec<SettingField>, String> {
        work(move || settings::read(group)).await
    }

    /// Validates a batch and returns the domains, keys, values and refresh target.
    pub async fn preview_changes(
        group: SettingGroup,
        edits: Vec<SettingEdit>,
    ) -> Result<ChangePlan, String> {
        work(move || settings::preview(group, edits)).await
    }

    /// Applies or restores a batch with per-key conflict and result reporting.
    pub async fn apply_changes(
        group: SettingGroup,
        edits: Vec<SettingEdit>,
        refresh: bool,
    ) -> Result<ChangeOutcome, String> {
        work(move || settings::execute(group, edits, refresh)).await
    }

    /// Refreshes the process for a saved preference group.
    pub async fn refresh_settings(group: SettingGroup) -> Result<(), String> {
        work(move || settings::refresh(group)).await
    }

    /// Reads system, storage and battery information.
    pub async fn system_info() -> Result<SystemInfo, String> {
        work(|| Ok(system::get_system_info())).await
    }

    /// Samples the available built-in motion, lid and light sensors.
    pub async fn sensor_snapshot() -> Result<Option<SensorSnapshot>, String> {
        #[cfg(target_os = "macos")]
        return work(|| macos_sensors::read().map(Some)).await;
        #[cfg(not(target_os = "macos"))]
        Ok(None)
    }

    /// Temporarily disables the built-in keyboard and trackpad as one operation.
    pub async fn start_cleaning(seconds: u32) -> Result<CleaningStart, String> {
        #[cfg(target_os = "macos")]
        return work(move || macos_cleaning::start(seconds)).await;
        #[cfg(not(target_os = "macos"))]
        {
            let _ = seconds;
            Ok(CleaningStart {
                remaining_seconds: 0,
                issue: Some(api::entity::CleaningIssue::Unsupported),
            })
        }
    }

    /// Reads the remaining duration of the active cleaning session.
    pub async fn cleaning_remaining() -> Result<u32, String> {
        #[cfg(target_os = "macos")]
        return work(macos_cleaning::remaining).await;
        #[cfg(not(target_os = "macos"))]
        Ok(0)
    }

    /// Ends the cleaning session and returns the built-in inputs to macOS.
    pub async fn stop_cleaning() -> Result<(), String> {
        #[cfg(target_os = "macos")]
        return work(macos_cleaning::stop).await;
        #[cfg(not(target_os = "macos"))]
        Ok(())
    }

    /// Opens the Input Monitoring or Accessibility panel required by cleaning mode.
    pub async fn open_cleaning_permissions(accessibility: bool) -> Result<(), String> {
        #[cfg(target_os = "macos")]
        return work(move || macos_cleaning::open_permissions(accessibility)).await;
        #[cfg(not(target_os = "macos"))]
        {
            let _ = accessibility;
            Ok(())
        }
    }

    /// Reads old Flutter theme and language from the app's persistent domain.
    pub async fn legacy_preferences() -> Result<LegacyPreferences, String> {
        work(|| {
            let legacy = settings::domain("com.cakeal.shellAssistant")?;
            Ok(LegacyPreferences {
                mode: legacy
                    .get("flutter.mode")
                    .and_then(plist::Value::as_string)
                    .map(str::to_owned),
                locale: legacy
                    .get("flutter.locale")
                    .and_then(plist::Value::as_string)
                    .map(str::to_owned),
            })
        })
        .await
    }

    /// Opens a native picker for an app bundle or directory.
    pub async fn choose_path(directory: bool) -> Result<Option<String>, String> {
        use nsh_core::file_dialog::{FileFilter, OpenDialog};
        let dialog = if directory {
            OpenDialog::folders()
        } else {
            OpenDialog::files()
                .filter(FileFilter::new("Applications", ["app"]))
                .directory("/Applications")
        };
        Ok(pick_paths(dialog)
            .await?
            .and_then(|paths| paths.into_iter().next())
            .map(|path| path.to_string_lossy().into_owned()))
    }

    /// Inspects the most recently added app in either Applications folder.
    pub async fn latest_app() -> Result<Option<AppDetails>, String> {
        work(tools::latest_app).await
    }

    /// Removes quarantine from the selected unsigned bundle.
    pub async fn remove_quarantine(path: String) -> Result<AppDetails, String> {
        work(move || tools::remove_quarantine(&path)).await
    }

    /// Inspects the architecture, quarantine attribute and signature of an app.
    pub async fn inspect_app(path: String) -> Result<AppDetails, String> {
        work(move || tools::inspect(&path)).await
    }

    /// Copies the app's ICNS and converts it to an iconset in Downloads.
    pub async fn extract_icon(path: String) -> Result<ExtractedIcon, String> {
        work(move || tools::extract_icon(&path)).await
    }

    /// Resets macOS TCC privacy permissions for the specified bundle identifier.
    pub async fn reset_app_privacy(bundle_id: String, service: TccService) -> Result<(), String> {
        work(move || tools::reset_app_privacy(&bundle_id, service)).await
    }

    /// Applies an ad-hoc deep signature to the selected app bundle and re-inspects it.
    pub async fn resign_adhoc(path: String) -> Result<AppDetails, String> {
        work(move || tools::resign_adhoc(&path)).await
    }

    /// Lists existing user Library locations associated with the bundle identifier.
    pub async fn app_data_locations(bundle_id: String) -> Result<Vec<AppDataLocation>, String> {
        work(move || tools::app_data_locations(&bundle_id)).await
    }

    /// Reveals a user Library file or directory in Finder.
    pub async fn open_app_data_path(path: String) -> Result<(), String> {
        work(move || tools::open_app_data_path(&path)).await
    }

    /// Reads a known system folder and measures its accessible contents.
    pub async fn folder_info(id: FolderId) -> Result<FolderInfo, String> {
        work(move || tools::folder_info(id)).await
    }

    /// Opens a known system folder in Finder.
    pub async fn open_folder(id: FolderId) -> Result<(), String> {
        work(move || tools::open_folder(id)).await
    }

    /// Reads the current system or simulated hardware accent color.
    pub async fn accent_color() -> Result<AccentColorInfo, String> {
        work(tools::read_accent_color).await
    }

    /// Writes and reads back the current user's accent color.
    pub async fn set_accent_color(number: i32, hardware: bool) -> Result<AccentColorInfo, String> {
        work(move || {
            tools::accent_color(number, hardware)?;
            tools::read_accent_color()
        })
        .await
    }

    /// Reads startup preferences and the automatic startup availability.
    pub async fn read_boot_options() -> Result<BootOptions, String> {
        work(boot::read).await
    }

    /// Requests system administrator authorization for one NVRAM operation.
    pub async fn apply_boot_option(
        action: BootAction,
        expected: Option<u16>,
        value: Option<u16>,
    ) -> Result<BootOptions, String> {
        let byte = |value: Option<u16>| {
            value
                .map(u8::try_from)
                .transpose()
                .map_err(|err| err.to_string())
        };
        let expected = byte(expected)?;
        let value = byte(value)?;
        work(move || boot::apply(action, expected, value)).await
    }

    /// Reads the current build and reported transparency-indicator override.
    pub async fn indicator_status() -> Result<IndicatorStatus, String> {
        work(tools::indicator).await
    }

    /// Returns the Terminal commands for the app control indicator override.
    pub fn indicator_commands() -> String {
        tools::indicator_commands_text()
    }

    /// Requests administrator authorization to hide the app control indicator.
    pub async fn hide_indicator() -> Result<IndicatorStatus, String> {
        work(tools::hide_indicator).await
    }

    /// Reads the menu bar spacing preferences for the current Mac.
    pub async fn menu_bar_spacing() -> Result<MenuBarSpacingStatus, String> {
        work(menu_spacing::read).await
    }

    /// Writes both menu bar spacing preferences for the current Mac.
    pub async fn set_menu_bar_spacing(
        preset: SpacingChoice,
        expected: SpacingHostValues,
    ) -> Result<MenuBarSpacingStatus, String> {
        work(move || menu_spacing::apply(preset, expected)).await
    }

    /// Checks the latest stable GitHub Release against the current app version.
    pub async fn check_update(version: String) -> Result<Option<ReleaseInfo>, String> {
        work(move || updater::check_update(&version)).await
    }
}
