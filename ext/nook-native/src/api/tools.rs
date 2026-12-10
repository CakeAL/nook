use std::{
    fs::{self, OpenOptions},
    io,
    path::{Path, PathBuf},
    process::Command,
};

use plist::{Dictionary, Value};
use walkdir::WalkDir;

use super::{
    entity::{
        AccentColorInfo, AppDataLocation, AppDetails, ExtractedIcon, FolderId, FolderInfo,
        IndicatorState, IndicatorStatus, SignatureKind, TccService,
    },
    util::{checked, run_privileged},
};

fn app_bundle(path: &str) -> Result<PathBuf, String> {
    let path = Path::new(path);
    if !path.is_absolute() || path.extension().is_none_or(|ext| ext != "app") || !path.is_dir() {
        return Err("Choose a macOS .app bundle".into());
    }
    path.canonicalize().map_err(|err| err.to_string())
}

fn single_component(value: &str, key: &str) -> Result<String, String> {
    if !value.is_empty()
        && Path::new(value)
            .file_name()
            .is_some_and(|name| name == value)
    {
        Ok(value.to_owned())
    } else {
        Err(format!("Missing or invalid {key}"))
    }
}

fn bundle_plist(bundle: &Path) -> Result<Dictionary, String> {
    Value::from_file(bundle.join("Contents/Info.plist"))
        .map_err(|err| err.to_string())?
        .into_dictionary()
        .ok_or_else(|| "Invalid Info.plist".into())
}

fn plist_string(plist: &Dictionary, key: &str) -> Option<String> {
    plist
        .get(key)
        .and_then(Value::as_string)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_owned)
}

fn bundle_value(bundle: &Path, key: &str) -> Result<String, String> {
    let plist = bundle_plist(bundle)?;
    let value = plist
        .get(key)
        .and_then(Value::as_string)
        .ok_or_else(|| format!("Missing or invalid {key}"))?;
    single_component(value, key)
}

fn is_hardened_runtime(signing_details: &str) -> bool {
    signing_details.lines().any(|line| {
        (line.starts_with("CodeDirectory ") || line.contains("flags=")) && line.contains("(runtime)")
    })
}

fn parse_entitlements(bytes: &[u8]) -> Vec<String> {
    if bytes.is_empty() {
        return Vec::new();
    }
    let Ok(Value::Dictionary(dict)) = Value::from_reader(io::Cursor::new(bytes)) else {
        return Vec::new();
    };
    let mut keys: Vec<String> = dict.keys().cloned().collect();
    keys.sort();
    keys
}

fn read_entitlements(bundle: &Path) -> Vec<String> {
    let Ok(output) = Command::new("/usr/bin/codesign")
        .args(["-d", "--entitlements", ":-", "--xml"])
        .arg(bundle)
        .output()
    else {
        return Vec::new();
    };
    if !output.status.success() {
        return Vec::new();
    }
    parse_entitlements(&output.stdout)
}

pub(crate) fn inspect(path: &str) -> Result<AppDetails, String> {
    let bundle = app_bundle(path)?;
    let plist = bundle_plist(&bundle)?;
    let executable_name = plist
        .get("CFBundleExecutable")
        .and_then(Value::as_string)
        .ok_or_else(|| "Missing or invalid CFBundleExecutable".to_owned())
        .and_then(|value| single_component(value, "CFBundleExecutable"))?;
    let executable = bundle.join("Contents/MacOS").join(executable_name);
    if !executable.is_file() {
        return Err("The bundle executable is missing".into());
    }

    let info = checked(Command::new("/usr/bin/file").arg("-b").arg(executable))?;
    let info = String::from_utf8_lossy(&info);
    let architectures = ["arm64", "x86_64", "PowerPC"]
        .into_iter()
        .filter(|needle| info.contains(needle))
        .map(str::to_owned)
        .collect();

    let quarantined = is_quarantined(&bundle)?;
    let (signature, signing_details) = signature(&bundle)?;
    let hardened_runtime = is_hardened_runtime(&signing_details);
    let entitlements = read_entitlements(&bundle);
    let name = bundle
        .file_name()
        .unwrap_or_default()
        .to_string_lossy()
        .into_owned();
    Ok(AppDetails {
        path: bundle.to_string_lossy().into_owned(),
        name,
        architectures,
        quarantined,
        signature,
        signing_details,
        bundle_id: plist_string(&plist, "CFBundleIdentifier"),
        minimum_system_version: plist_string(&plist, "LSMinimumSystemVersion"),
        hardened_runtime,
        entitlements,
    })
}

fn is_quarantined(bundle: &Path) -> Result<bool, String> {
    let attrs = checked(Command::new("/usr/bin/xattr").arg(bundle))?;
    Ok(String::from_utf8_lossy(&attrs)
        .lines()
        .any(|line| line == "com.apple.quarantine"))
}

fn signature(bundle: &Path) -> Result<(SignatureKind, String), String> {
    let output = Command::new("/usr/bin/codesign")
        .env("LC_ALL", "C")
        .args(["-dv", "--verbose=2"])
        .arg(bundle)
        .output()
        .map_err(|err| err.to_string())?;
    let details = String::from_utf8_lossy(&output.stderr).trim().to_owned();
    let status = if output.status.success() {
        if details.lines().any(|line| line == "Signature=adhoc") {
            SignatureKind::AdHoc
        } else {
            SignatureKind::Signed
        }
    } else if details.ends_with(": code object is not signed at all") {
        SignatureKind::Unsigned
    } else {
        SignatureKind::Unknown
    };
    Ok((status, details))
}

pub(crate) fn remove_quarantine(path: &str) -> Result<AppDetails, String> {
    let bundle = app_bundle(path)?;
    if signature(&bundle)?.0 != SignatureKind::Unsigned {
        return Err("Choose an unsigned application".into());
    }
    if is_quarantined(&bundle)? {
        checked(
            Command::new("/usr/bin/xattr")
                .args(["-d", "com.apple.quarantine"])
                .arg(&bundle),
        )?;
    }
    inspect(path)
}

pub(super) fn validate_bundle_id(bundle_id: &str) -> Result<&str, String> {
    let valid = !bundle_id.is_empty()
        && bundle_id.len() <= 255
        && bundle_id.contains('.')
        && !bundle_id.starts_with(['.', '-'])
        && !bundle_id.ends_with(['.', '-'])
        && !bundle_id.contains("..")
        && bundle_id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'.' | b'-' | b'_'));
    if valid {
        Ok(bundle_id)
    } else {
        Err("Invalid bundle identifier".into())
    }
}

#[cfg(target_os = "macos")]
pub(super) fn app_preference_identity(path: &str) -> Result<(String, String), String> {
    let bundle = app_bundle(path)?;
    let plist = bundle_plist(&bundle)?;
    let bundle_id = plist_string(&plist, "CFBundleIdentifier")
        .ok_or_else(|| "Missing bundle identifier".to_owned())?;
    validate_bundle_id(&bundle_id)?;
    let name = plist_string(&plist, "CFBundleDisplayName")
        .or_else(|| plist_string(&plist, "CFBundleName"))
        .or_else(|| {
            bundle
                .file_stem()
                .map(|stem| stem.to_string_lossy().into_owned())
        })
        .unwrap_or_else(|| bundle_id.clone());
    Ok((name, bundle_id))
}

pub(crate) fn reset_app_privacy(bundle_id: &str, service: TccService) -> Result<(), String> {
    let bundle_id = validate_bundle_id(bundle_id)?;
    let service = match service {
        TccService::All => "All",
        TccService::Camera => "Camera",
        TccService::Microphone => "Microphone",
        TccService::ScreenCapture => "ScreenCapture",
        TccService::Accessibility => "Accessibility",
    };
    checked(Command::new("/usr/bin/tccutil").args(["reset", service, bundle_id])).map(drop)
}

pub(crate) fn resign_adhoc(path: &str) -> Result<AppDetails, String> {
    let bundle = app_bundle(path)?;
    checked(
        Command::new("/usr/bin/codesign")
            .args(["--force", "--deep", "--sign", "-"])
            .arg(&bundle),
    )?;
    inspect(path)
}

fn measure_path(path: &Path) -> (u64, bool) {
    let Ok(meta) = fs::metadata(path) else {
        return (0, false);
    };
    if meta.is_file() {
        return (meta.len(), true);
    }
    let mut bytes = 0u64;
    let mut complete = true;
    for entry in WalkDir::new(path) {
        match entry.and_then(|entry| entry.metadata()) {
            Ok(metadata) if metadata.is_file() => bytes = bytes.saturating_add(metadata.len()),
            Ok(_) => {}
            Err(_) => complete = false,
        }
    }
    (bytes, complete)
}

pub(crate) fn app_data_locations(bundle_id: &str) -> Result<Vec<AppDataLocation>, String> {
    let bundle_id = validate_bundle_id(bundle_id)?;
    let library = home()?.join("Library");
    let mut locations = Vec::new();
    for (category, path) in [
        (
            "applicationSupport",
            library.join("Application Support").join(bundle_id),
        ),
        (
            "preferences",
            library.join("Preferences").join(format!("{bundle_id}.plist")),
        ),
        ("caches", library.join("Caches").join(bundle_id)),
        ("containers", library.join("Containers").join(bundle_id)),
    ] {
        if path.try_exists().unwrap_or(false) {
            let (bytes, complete) = measure_path(&path);
            locations.push(AppDataLocation {
                category: category.into(),
                path: path.to_string_lossy().into_owned(),
                bytes,
                complete,
            });
        }
    }

    let launch_agents = library.join("LaunchAgents");
    if let Ok(entries) = fs::read_dir(launch_agents) {
        let mut agent_paths: Vec<PathBuf> = entries
            .flatten()
            .map(|entry| entry.path())
            .filter(|path| {
                path.file_name()
                    .and_then(|name| name.to_str())
                    .is_some_and(|name| name.contains(bundle_id))
            })
            .collect();
        agent_paths.sort();
        for path in agent_paths {
            let (bytes, complete) = measure_path(&path);
            locations.push(AppDataLocation {
                category: "launchAgents".into(),
                path: path.to_string_lossy().into_owned(),
                bytes,
                complete,
            });
        }
    }
    Ok(locations)
}

pub(crate) fn open_app_data_path(path: &str) -> Result<(), String> {
    let library = home()?
        .join("Library")
        .canonicalize()
        .map_err(|err| err.to_string())?;
    let target = Path::new(path);
    if !target.is_absolute() {
        return Err("Invalid path".into());
    }
    let canonical = target.canonicalize().map_err(|err| err.to_string())?;
    if !canonical.starts_with(&library) {
        return Err("Path is outside the user Library folder".into());
    }
    checked(Command::new("/usr/bin/open").arg("-R").arg(&canonical)).map(drop)
}

#[cfg(target_os = "macos")]
fn added_date(path: &Path) -> Option<f64> {
    use objc2::rc::autoreleasepool;
    use objc2_foundation::{NSArray, NSDate, NSString, NSURL, NSURLAddedToDirectoryDateKey};

    autoreleasepool(|_| {
        let url = NSURL::fileURLWithPath(&NSString::from_str(path.to_str()?));
        // SAFETY: Foundation owns this immutable resource key constant.
        let key = unsafe { NSURLAddedToDirectoryDateKey };
        let values = url
            .resourceValuesForKeys_error(&NSArray::from_slice(&[key]))
            .ok()?;
        Some(
            values
                .objectForKey(key)?
                .downcast::<NSDate>()
                .ok()?
                .timeIntervalSince1970(),
        )
    })
}

#[cfg(not(target_os = "macos"))]
fn added_date(_: &Path) -> Option<f64> {
    None
}

pub(crate) fn latest_app() -> Result<Option<AppDetails>, String> {
    use std::time::UNIX_EPOCH;

    let mut roots = vec![PathBuf::from("/Applications")];
    if let Ok(home) = home() {
        roots.push(home.join("Applications"));
    }
    let mut candidates = Vec::new();
    for root in roots {
        let mut entries = WalkDir::new(root).min_depth(1).max_depth(3).into_iter();
        while let Some(entry) = entries.next() {
            let Ok(entry) = entry else { continue };
            let path = entry.path();
            if path
                .file_name()
                .and_then(|name| name.to_str())
                .is_some_and(|name| name.starts_with('.'))
            {
                if entry.file_type().is_dir() {
                    entries.skip_current_dir();
                }
                continue;
            }
            if entry.file_type().is_dir() && path.extension().is_some_and(|ext| ext == "app") {
                entries.skip_current_dir();
                let date_added = added_date(path);
                let date = date_added.or_else(|| {
                    path.metadata()
                        .ok()?
                        .created()
                        .ok()?
                        .duration_since(UNIX_EPOCH)
                        .ok()
                        .map(|age| age.as_secs_f64())
                });
                candidates.push((
                    date_added.is_some(),
                    date.unwrap_or(f64::NEG_INFINITY),
                    entry.into_path(),
                ));
            }
        }
    }
    candidates.sort_unstable_by(|left, right| {
        right
            .0
            .cmp(&left.0)
            .then_with(|| right.1.total_cmp(&left.1))
            .then_with(|| left.2.cmp(&right.2))
    });
    Ok(candidates
        .into_iter()
        .find_map(|(_, _, path)| inspect(path.to_str()?).ok()))
}

fn home() -> Result<PathBuf, String> {
    std::env::var_os("HOME")
        .map(PathBuf::from)
        .ok_or_else(|| "Home directory unavailable".into())
}

pub(crate) fn extract_icon(path: &str) -> Result<ExtractedIcon, String> {
    let bundle = app_bundle(path)?;
    let icon = bundle_value(&bundle, "CFBundleIconFile")?;
    let resources = bundle.join("Contents/Resources");
    let icon = resources.join(if icon.ends_with(".icns") {
        icon
    } else {
        format!("{icon}.icns")
    });
    let name = bundle
        .file_stem()
        .and_then(|value| value.to_str())
        .ok_or("Invalid app name")?;
    let downloads = home()?.join("Downloads");
    let icns = downloads.join(format!("{name}.icns"));
    let iconset = downloads.join(format!("{name}.iconset"));
    if icns.exists() || iconset.exists() {
        return Err(format!(
            "{name}.icns or {name}.iconset already exists in Downloads"
        ));
    }
    let mut source = fs::File::open(&icon).map_err(|err| format!("{}: {err}", icon.display()))?;
    let temporary = tempfile::tempdir_in(&downloads).map_err(|err| err.to_string())?;
    let converted = temporary.path().join("output.iconset");
    checked(
        Command::new("/usr/bin/iconutil")
            .args(["--convert", "iconset", "--output"])
            .arg(&converted)
            .arg(&icon),
    )?;
    let mut output = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&icns)
        .map_err(|err| err.to_string())?;
    let result = (|| -> io::Result<()> {
        io::copy(&mut source, &mut output)?;
        fs::rename(&converted, &iconset)?;
        Ok(())
    })();
    if let Err(err) = result {
        let _ = fs::remove_file(&icns);
        if iconset.exists() {
            let _ = fs::remove_dir_all(&iconset);
        }
        return Err(err.to_string());
    }
    Ok(ExtractedIcon {
        icns: icns.to_string_lossy().into_owned(),
        iconset: iconset.to_string_lossy().into_owned(),
    })
}

fn folder(id: FolderId) -> Result<PathBuf, String> {
    match id {
        FolderId::Wallpapers => Ok("/System/Library/Desktop Pictures".into()),
        FolderId::Dynamic => Ok("/Library/Application Support/com.apple.idleassetsd/Customer".into()),
        FolderId::Recordings => {
            Ok(home()?
                .join("Library/Group Containers/group.com.apple.VoiceMemos.shared/Recordings"))
        }
        FolderId::IosBackups => {
            Ok(home()?.join("Library/Application Support/MobileSync/Backup"))
        }
        FolderId::XcodeDerivedData => Ok(home()?.join("Library/Developer/Xcode/DerivedData")),
        FolderId::CoreSimulator => Ok(home()?.join("Library/Developer/CoreSimulator")),
    }
}

pub(crate) fn folder_info(id: FolderId) -> Result<FolderInfo, String> {
    let path = folder(id)?;
    if !path.try_exists().map_err(|err| err.to_string())? {
        return Ok(FolderInfo {
            path: path.to_string_lossy().into_owned(),
            bytes: None,
            complete: false,
        });
    }
    let (bytes, complete) = measure_path(&path);
    Ok(FolderInfo {
        path: path.to_string_lossy().into_owned(),
        bytes: Some(bytes),
        complete,
    })
}

pub(crate) fn open_folder(id: FolderId) -> Result<(), String> {
    checked(Command::new("/usr/bin/open").arg(folder(id)?)).map(drop)
}

const ACCENT_COLOR: &str = "AppleAccentColor";
const HARDWARE_ACCENT: &str = "NSColorSimulateHardwareAccent";
const HARDWARE_ENCLOSURE: &str = "NSColorSimulatedHardwareEnclosureNumber";

enum AccentWrite {
    Set(&'static str, &'static str, String),
    Delete(&'static str),
}

fn accent_writes(number: i32, hardware: bool) -> Result<[AccentWrite; 3], String> {
    use AccentWrite::{Delete, Set};

    if hardware && (3..=17).contains(&number) {
        Ok([
            Delete(ACCENT_COLOR),
            Set(HARDWARE_ENCLOSURE, "-int", number.to_string()),
            Set(HARDWARE_ACCENT, "-bool", "true".into()),
        ])
    } else if !hardware && (-2..=6).contains(&number) {
        Ok([
            Set(ACCENT_COLOR, "-int", number.to_string()),
            Delete(HARDWARE_ACCENT),
            Delete(HARDWARE_ENCLOSURE),
        ])
    } else {
        Err("Unknown accent color".into())
    }
}

fn accent_details(number: i32, hardware: bool) -> AccentColorInfo {
    let command = accent_writes(number, hardware).ok().map(|writes| {
        writes
            .map(|write| match write {
                AccentWrite::Set(key, flag, value) => {
                    format!("/usr/bin/defaults write -g {key} {flag} {value}")
                }
                AccentWrite::Delete(key) => format!(
                    "(if /usr/bin/defaults read -g {key} >/dev/null 2>&1; then /usr/bin/defaults delete -g {key}; fi)"
                ),
            })
            .join(" &&\n")
    });
    AccentColorInfo {
        number,
        hardware,
        command,
    }
}

pub(crate) fn read_accent_color() -> Result<AccentColorInfo, String> {
    let values = super::settings::domain("NSGlobalDomain")?;
    let number = |key| {
        values
            .get(key)
            .and_then(Value::as_signed_integer)
            .and_then(|value| i32::try_from(value).ok())
    };
    let hardware = values.get(HARDWARE_ACCENT).and_then(Value::as_boolean) == Some(true);
    if hardware
        && let Some(number) = number(HARDWARE_ENCLOSURE)
        && (3..=17).contains(&number)
    {
        return Ok(accent_details(number, true));
    }
    Ok(accent_details(number(ACCENT_COLOR).unwrap_or(-2), false))
}

pub(crate) fn accent_color(number: i32, hardware: bool) -> Result<(), String> {
    let writes = accent_writes(number, hardware)?;
    let values = super::settings::domain("NSGlobalDomain")?;
    for write in writes {
        match write {
            AccentWrite::Set(key, flag, value) => {
                checked(
                    Command::new("/usr/bin/defaults").args(["write", "-g", key, flag, &value]),
                )?;
            }
            AccentWrite::Delete(key) if values.contains_key(key) => {
                checked(Command::new("/usr/bin/defaults").args(["delete", "-g", key]))?;
            }
            AccentWrite::Delete(_) => {}
        }
    }
    Ok(())
}

#[cfg(target_os = "macos")]
pub(crate) fn macos_major() -> Result<u32, String> {
    use std::sync::OnceLock;
    static MAJOR: OnceLock<Result<u32, String>> = OnceLock::new();
    MAJOR
        .get_or_init(|| {
            let major = objc2_foundation::NSProcessInfo::processInfo()
                .operatingSystemVersion()
                .majorVersion;
            u32::try_from(major).map_err(|_| "Unknown macOS version".to_owned())
        })
        .clone()
}

#[cfg(not(target_os = "macos"))]
pub(crate) fn macos_major() -> Result<u32, String> {
    Err("macOS is required".into())
}

const INDICATOR_FLAG: &str = "AX_TRANSPARENCY_INDICATOR";
const INDICATOR_DOMAIN: &str = "/Library/Preferences/FeatureFlags/Domain/TCC";
const INDICATOR_FOLDER: &str = "/Library/Preferences/FeatureFlags/Domain";

fn indicator_available() -> bool {
    Value::from_file("/System/Library/FeatureFlags/Domain/TCC.plist")
        .ok()
        .and_then(Value::into_dictionary)
        .is_some_and(|flags| flags.contains_key(INDICATOR_FLAG))
}

fn indicator_commands() -> [String; 2] {
    [
        format!("/bin/mkdir -p {INDICATOR_FOLDER}"),
        format!(
            "/usr/bin/defaults write {INDICATOR_DOMAIN} {INDICATOR_FLAG} -dict Enabled -bool false"
        ),
    ]
}

pub(crate) fn indicator() -> Result<IndicatorStatus, String> {
    let file = "/Library/Preferences/FeatureFlags/Domain/TCC.plist";
    let override_state = match fs::File::open(file) {
        Ok(file) => {
            let values = Value::from_reader(file).map_err(|err| err.to_string())?;
            values
                .as_dictionary()
                .and_then(|values| values.get(INDICATOR_FLAG))
                .map(|value| {
                    value
                        .as_dictionary()
                        .and_then(|flag| flag.get("Enabled"))
                        .and_then(Value::as_boolean)
                        .map(|enabled| {
                            if enabled {
                                IndicatorState::Shown
                            } else {
                                IndicatorState::Hidden
                            }
                        })
                        .unwrap_or(IndicatorState::Unknown)
                })
                .unwrap_or(IndicatorState::System)
        }
        Err(err) if err.kind() == io::ErrorKind::NotFound => IndicatorState::System,
        Err(_) => IndicatorState::Unknown,
    };
    Ok(IndicatorStatus {
        available: indicator_available(),
        override_state,
    })
}

pub(crate) fn indicator_commands_text() -> String {
    indicator_commands()
        .map(|line| format!("sudo {line}"))
        .join(" &&\n")
}

pub(crate) fn hide_indicator() -> Result<IndicatorStatus, String> {
    if !indicator_available() {
        return Err("This macOS build does not expose the app control indicator flag".into());
    }
    let command = indicator_commands().join(" && ");
    run_privileged(&command)?;
    let current = indicator()?;
    if current.override_state != IndicatorState::Hidden {
        return Err("Unable to confirm the menu bar indicator override".into());
    }
    Ok(current)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn single_component_rejects_traversal_and_empty() {
        assert_eq!(single_component("Nook", "CFBundleExecutable").unwrap(), "Nook");
        assert!(single_component("", "CFBundleExecutable").is_err());
        assert!(single_component("../evil", "CFBundleExecutable").is_err());
        assert!(single_component("sub/bin", "CFBundleExecutable").is_err());
    }

    #[test]
    fn accent_writes_validates_system_and_hardware_ranges() {
        assert!(accent_writes(-2, false).is_ok());
        assert!(accent_writes(6, false).is_ok());
        assert!(accent_writes(7, false).is_err());
        assert!(accent_writes(3, true).is_ok());
        assert!(accent_writes(17, true).is_ok());
        assert!(accent_writes(2, true).is_err());
    }

    #[test]
    fn validates_bundle_id_and_parses_entitlements() {
        assert_eq!(
            validate_bundle_id("com.cakeal.shellAssistant").unwrap(),
            "com.cakeal.shellAssistant"
        );
        assert!(validate_bundle_id("").is_err());
        assert!(validate_bundle_id("nodot").is_err());
        assert!(validate_bundle_id("com..evil").is_err());
        assert!(validate_bundle_id("com.evil/path").is_err());

        assert!(is_hardened_runtime("CodeDirectory v=20500 size=123 flags=0x10000(runtime)"));
        assert!(!is_hardened_runtime("CodeDirectory v=20400 size=123 flags=0x2(adhoc)"));

        let xml = br#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>com.apple.security.network.client</key><true/>
  <key>com.apple.security.cs.allow-jit</key><true/>
</dict></plist>"#;
        assert_eq!(
            parse_entitlements(xml),
            vec![
                "com.apple.security.cs.allow-jit",
                "com.apple.security.network.client"
            ]
        );
        assert!(parse_entitlements(b"").is_empty());
    }
}
