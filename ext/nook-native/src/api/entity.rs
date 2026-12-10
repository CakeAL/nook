use nsh_core::{JsonValue, prelude::*};

/// Reason why cleaning mode could not take control of the built-in devices.
#[derive(Debug, Clone, Copy, PropEnum)]
pub enum CleaningIssue {
    /// The Mac has no recognized built-in keyboard and trackpad pair.
    Unsupported,
    /// Input Monitoring access is required or has not taken effect.
    Permission,
    /// Accessibility access is required to filter session keyboard events.
    Accessibility,
    /// macOS disallows the built-in trackpad being seized.
    DeviceRestricted,
    /// A built-in device is in use or could not be locked.
    DeviceBusy,
}

/// Result of attempting to start a cleaning session.
#[derive(JsObject)]
pub struct CleaningStart {
    /// Seconds remaining in the active session, rounded up.
    pub remaining_seconds: u32,
    /// A device or permission issue when the session could not start.
    pub issue: Option<CleaningIssue>,
}

/// Supported system preference group identifiers.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PropEnum)]
pub enum SettingGroup {
    /// Screenshot capture preferences (`com.apple.screencapture`).
    Screenshot,
    /// Dock preferences (`com.apple.dock`).
    Dock,
    /// Finder and desktop services preferences.
    Finder,
    /// Desktop window management, input indicator, and notification preferences.
    Desktop,
    /// Keyboard repeat, dialog panel expansion, and crash reporting preferences.
    Keyboard,
}

/// Outcome status for a single preference edit.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PropEnum)]
pub enum ResultStatus {
    /// Written and verified by readback.
    Saved,
    /// Skipped because the stored token changed outside Nook.
    Conflict,
    /// Failed before or during write.
    Failed,
    /// Written, but readback failed or did not match.
    Unconfirmed,
    /// Already equal to the target value.
    Unchanged,
}

/// Code signing state of an application bundle.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PropEnum)]
pub enum SignatureKind {
    /// Signed with a non-adhoc certificate.
    Signed,
    /// Ad-hoc code signature.
    AdHoc,
    /// Not signed at all.
    Unsigned,
    /// Could not determine the signing state.
    Unknown,
}

/// Startup NVRAM option target.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PropEnum)]
pub enum BootAction {
    /// Lid/power automatic startup preference (`BootPreference`).
    Auto,
    /// Startup chime mute preference (`StartupMute`).
    Mute,
}

/// Configured override state for the app control transparency indicator.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PropEnum)]
pub enum IndicatorState {
    /// No local override file or key; follows macOS default.
    System,
    /// Explicitly configured to show.
    Shown,
    /// Explicitly configured to hide.
    Hidden,
    /// Existing override file could not be interpreted.
    Unknown,
}

/// Reported menu bar icon spacing state.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PropEnum)]
pub enum SpacingPreset {
    /// System default spacing.
    System,
    /// Compact preset (8 pt).
    Compact,
    /// Tighter preset (4 pt).
    Tighter,
    /// Custom numeric override outside built-in presets.
    Custom,
}

/// Writable menu bar icon spacing preset choice.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PropEnum)]
pub enum SpacingChoice {
    /// System default spacing (deletes host overrides).
    System,
    /// Compact preset (8 pt).
    Compact,
    /// Tighter preset (4 pt).
    Tighter,
}

/// Scroll edge styles exposed by macOS 27.
#[derive(Debug, Clone, Copy, PropEnum)]
pub enum ScrollEdgeStyle {
    /// Turns off the scroll edge effect.
    Transparent,
    /// Uses a softer background with the scroll edge effect enabled.
    Softer,
    /// Uses the standard background with the scroll edge effect enabled.
    Standard,
}

/// A stored scroll edge preference, including the absence of an override.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PropEnum)]
pub enum ScrollEdgeValue {
    /// No override is stored in this preference domain.
    Default,
    /// The flag is explicitly set to true.
    Enabled,
    /// The flag is explicitly set to false.
    Disabled,
    /// An existing override is not a Boolean.
    Invalid,
}

/// The stored scroll edge overrides in one preference domain.
#[derive(Debug, Clone, Copy, PartialEq, Eq, JsObject)]
pub struct ScrollEdgePreferences {
    /// Background rendering override.
    pub background: ScrollEdgeValue,
    /// Scroll edge effect override.
    pub effect: ScrollEdgeValue,
}

/// An app selected for its own scroll edge style override.
#[derive(JsObject)]
pub struct ScrollEdgeApp {
    /// Bundle display name or filename.
    pub name: String,
    /// Bundle identifier for the app preference domain.
    pub bundle_id: String,
    /// App-specific overrides, with missing keys inherited from the global domain.
    pub preferences: ScrollEdgePreferences,
}

/// Known macOS folder identifiers.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PropEnum)]
pub enum FolderId {
    /// Standard desktop pictures directory.
    Wallpapers,
    /// Dynamic wallpapers directory.
    Dynamic,
    /// Voice Memos recordings directory.
    Recordings,
    /// Local iPhone and iPad backup directory.
    IosBackups,
    /// Xcode DerivedData build cache directory.
    XcodeDerivedData,
    /// CoreSimulator device images and data directory.
    CoreSimulator,
}

/// macOS TCC privacy service categories for `tccutil reset`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PropEnum)]
pub enum TccService {
    /// Reset all privacy permissions for the app.
    All,
    /// Camera access permission.
    Camera,
    /// Microphone access permission.
    Microphone,
    /// Screen recording permission.
    ScreenCapture,
    /// Accessibility control permission.
    Accessibility,
}

/// Stored preference field state and optimistic concurrency token.
#[derive(Debug, Clone, JsObject)]
pub struct SettingField {
    /// Stable preference field identifier.
    pub id: String,
    /// Current decoded value (`null` when unset or invalid).
    pub value: JsonValue,
    /// Serialized XML plist value token used for conflict detection.
    pub token: Option<String>,
    /// Whether an existing stored value has an unexpected type.
    pub invalid: bool,
    /// Whether the preference is available on this macOS version.
    pub available: bool,
}

/// Requested preference change or reset.
#[derive(Debug, Clone, JsObject)]
pub struct SettingEdit {
    /// Target setting identifier.
    pub id: String,
    /// Desired display value (`null` deletes the key).
    pub value: JsonValue,
    /// Expected XML token before writing.
    pub expected: Option<String>,
    /// Optional serialized XML token to restore verbatim on undo.
    pub restore_token: Option<String>,
}

/// Single command preview entry for a planned preference edit.
#[derive(Debug, Clone, JsObject)]
pub struct ChangePreviewEntry {
    /// Target setting identifier.
    pub id: String,
    /// Target defaults domain.
    pub domain: String,
    /// Target defaults key.
    pub key: String,
    /// Normalized value to write (`null` when deleting).
    pub value: JsonValue,
    /// Shell-escaped `/usr/bin/defaults` command line.
    pub command: String,
}

/// Preview plan for a batch of preference edits.
#[derive(Debug, Clone, JsObject)]
pub struct ChangePlan {
    /// Planned command entries.
    pub entries: Vec<ChangePreviewEntry>,
    /// Process name to restart after saving, if any.
    pub refresh: Option<String>,
}

/// Per-item execution result returned after applying preference edits.
#[derive(Debug, Clone, JsObject)]
pub struct ChangeResultEntry {
    /// Target setting identifier.
    pub id: String,
    /// Execution status.
    pub status: ResultStatus,
    /// Error message when `status` is `failed` or `unconfirmed`.
    pub error: Option<String>,
    /// Readback XML token after a successful save.
    pub after: Option<String>,
}

/// Batch execution outcome for preference edits.
#[derive(Debug, Clone, JsObject)]
pub struct ChangeOutcome {
    /// Per-setting write outcomes.
    pub results: Vec<ChangeResultEntry>,
    /// Error message if refreshing the target process failed.
    pub refresh_error: Option<String>,
}

/// System hardware, OS, storage, and battery summary.
#[derive(Debug, Clone, JsObject)]
pub struct SystemInfo {
    /// Machine host name.
    pub host_name: Option<String>,
    /// Current user account name.
    pub user_name: Option<String>,
    /// Primary CPU brand string.
    pub cpu_model: String,
    /// Number of logical CPU cores.
    pub number_of_cpus: i32,
    /// Operating system name.
    pub system_name: Option<String>,
    /// Kernel version string.
    pub kernel_version: Option<String>,
    /// Operating system version string.
    pub os_version: Option<String>,
    /// Total physical memory in bytes.
    pub total_memory: u64,
    /// Total swap space in bytes.
    pub total_swap: u64,
    /// System Integrity Protection status string.
    pub sip_status: Option<String>,
    /// Formatted time elapsed since last boot.
    pub time_since_boot: Option<String>,
    /// Mounted disk volumes.
    pub disk_infos: Vec<DiskInfo>,
    /// Smart battery metrics, when present.
    pub battery_info: Option<BatteryInfo>,
}

/// Mounted storage volume summary.
#[derive(Debug, Clone, JsObject)]
pub struct DiskInfo {
    /// Volume name.
    pub name: String,
    /// File system format name.
    pub file_system: String,
    /// Disk hardware kind.
    pub disk_type: String,
    /// Mount point path.
    pub mount_point: String,
    /// Whether the volume is removable.
    pub removable: bool,
    /// Total capacity in bytes.
    pub total_space: u64,
    /// Available capacity in bytes.
    pub available_space: u64,
}

/// AppleSmartBattery metrics.
#[derive(Debug, Clone, Default, JsObject)]
pub struct BatteryInfo {
    /// Normalized charge percentage (0–100).
    pub current_capacity: u16,
    /// Raw current charge in mAh.
    pub apple_raw_current_capacity: Option<u32>,
    /// Design capacity in mAh.
    pub design_capacity: Option<u32>,
    /// Raw full charge capacity in mAh.
    pub apple_raw_max_capacity: Option<u32>,
    /// Nominal charge capacity in mAh.
    pub nominal_charge_capacity: Option<u32>,
}

/// Latest GitHub release metadata.
#[derive(Debug, Clone, Default, JsObject)]
pub struct ReleaseInfo {
    /// Release tag name.
    pub tag_name: String,
    /// Markdown release notes body.
    pub body: String,
}

/// Legacy Flutter preferences imported on first launch.
#[derive(Debug, Clone, Default, JsObject)]
pub struct LegacyPreferences {
    /// Saved theme mode, if any.
    pub mode: Option<String>,
    /// Saved locale code, if any.
    pub locale: Option<String>,
}

/// Inspected macOS `.app` bundle details.
#[derive(Debug, Clone, JsObject)]
pub struct AppDetails {
    /// Canonical path to the `.app` bundle.
    pub path: String,
    /// Bundle directory name.
    pub name: String,
    /// Detected binary architectures.
    pub architectures: Vec<String>,
    /// Whether `com.apple.quarantine` is present.
    pub quarantined: bool,
    /// Code signature classification.
    pub signature: SignatureKind,
    /// Raw `codesign` diagnostic details.
    pub signing_details: String,
    /// Application bundle identifier (`CFBundleIdentifier`), when present.
    pub bundle_id: Option<String>,
    /// Minimum supported macOS version (`LSMinimumSystemVersion`), when present.
    pub minimum_system_version: Option<String>,
    /// Whether Hardened Runtime is enabled on the code signature.
    pub hardened_runtime: bool,
    /// Sorted entitlement keys declared by the code signature.
    pub entitlements: Vec<String>,
}

/// Existing user Library directory or file associated with an app bundle ID.
#[derive(Debug, Clone, JsObject)]
pub struct AppDataLocation {
    /// Library category key (`applicationSupport`, `preferences`, `caches`, `containers`, `launchAgents`).
    pub category: String,
    /// Full path on disk.
    pub path: String,
    /// Accessible byte size on disk.
    pub bytes: u64,
    /// Whether all nested entries were readable without errors.
    pub complete: bool,
}

/// Paths created in Downloads when extracting an app icon.
#[derive(Debug, Clone, JsObject)]
pub struct ExtractedIcon {
    /// Extracted `.icns` file path.
    pub icns: String,
    /// Converted `.iconset` directory path.
    pub iconset: String,
}

/// Measured folder location and accessible byte total.
#[derive(Debug, Clone, JsObject)]
pub struct FolderInfo {
    /// Resolved folder path.
    pub path: String,
    /// Total accessible bytes (`null` when the folder does not exist).
    pub bytes: Option<u64>,
    /// Whether every directory entry could be read without errors.
    pub complete: bool,
}

/// Active accent color configuration and equivalent `defaults` command.
#[derive(Debug, Clone, JsObject)]
pub struct AccentColorInfo {
    /// System accent number or hardware enclosure number.
    pub number: i32,
    /// Whether simulated hardware enclosure accent is active.
    pub hardware: bool,
    /// Equivalent terminal commands, when valid.
    pub command: Option<String>,
}

/// Startup NVRAM option state and availability.
#[derive(Debug, Clone, JsObject)]
pub struct BootOptions {
    /// Whether automatic boot customization is supported on this Mac.
    pub auto_supported: bool,
    /// Stored `BootPreference` byte, if set.
    pub auto: Option<u16>,
    /// Stored `StartupMute` byte, if set.
    pub mute: Option<u16>,
}

/// Transparency indicator override availability and current state.
#[derive(Debug, Clone, JsObject)]
pub struct IndicatorStatus {
    /// Whether the current macOS build exposes `AX_TRANSPARENCY_INDICATOR`.
    pub available: bool,
    /// Current override state.
    pub override_state: IndicatorState,
}

/// Current-host menu bar spacing values (`NSStatusItemSpacing`, `NSStatusItemSelectionPadding`).
#[derive(Debug, Clone, PartialEq, Eq, JsObject)]
pub struct SpacingHostValues {
    /// Stored `NSStatusItemSpacing` value, if set.
    pub spacing: Option<i64>,
    /// Stored `NSStatusItemSelectionPadding` value, if set.
    pub padding: Option<i64>,
}

/// Menu bar icon spacing support and active configuration.
#[derive(Debug, Clone, JsObject)]
pub struct MenuBarSpacingStatus {
    /// Whether menu bar spacing customization is supported on this macOS version.
    pub supported: bool,
    /// Current matched preset (`null` when unsupported).
    pub preset: Option<SpacingPreset>,
    /// Current-host stored values (`null` when unsupported).
    pub host: Option<SpacingHostValues>,
    /// Whether global `AnyHost` spacing overrides are also present.
    pub has_shared_overrides: bool,
}

/// Three-axis sensor vector reading.
#[derive(Debug, Clone, Copy, PartialEq, JsObject)]
pub struct Vector3 {
    /// X-axis value.
    pub x: f64,
    /// Y-axis value.
    pub y: f64,
    /// Z-axis value.
    pub z: f64,
}

/// Built-in hardware sensor snapshot.
#[derive(Debug, Clone, Default, JsObject)]
pub struct SensorSnapshot {
    /// Hinge lid angle in degrees (0–360), when available.
    pub lid_degrees: Option<u16>,
    /// Three-axis accelerometer reading in g, when available.
    pub acceleration: Option<Vector3>,
    /// Three-axis gyroscope reading in deg/s, when available.
    pub gyroscope: Option<Vector3>,
    /// Ambient light sensor illuminance in lux, when available.
    pub ambient_lux: Option<f64>,
}
