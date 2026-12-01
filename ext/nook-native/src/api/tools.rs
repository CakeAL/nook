use std::{
    fs::{self, OpenOptions},
    io,
    path::{Path, PathBuf},
    process::Command,
};

use plist::Value;
use serde_json::{Value as Json, json};
use walkdir::WalkDir;

use super::{entity::Architecture, util::checked};

fn app_bundle(path: &str) -> Result<PathBuf, String> {
    let path = Path::new(path);
    if !path.is_absolute() || path.extension().is_none_or(|ext| ext != "app") || !path.is_dir() {
        return Err("Choose a macOS .app bundle".into());
    }
    path.canonicalize().map_err(|err| err.to_string())
}

fn bundle_value(bundle: &Path, key: &str) -> Result<String, String> {
    let plist =
        Value::from_file(bundle.join("Contents/Info.plist")).map_err(|err| err.to_string())?;
    let value = plist
        .as_dictionary()
        .and_then(|dict| dict.get(key))
        .and_then(Value::as_string)
        .filter(|value| {
            !value.is_empty()
                && Path::new(value)
                    .file_name()
                    .is_some_and(|name| name == *value)
        })
        .ok_or_else(|| format!("Missing or invalid {key}"))?;
    Ok(value.to_owned())
}

pub(crate) fn inspect(path: &str) -> Result<Json, String> {
    let bundle = app_bundle(path)?;
    let executable = bundle
        .join("Contents/MacOS")
        .join(bundle_value(&bundle, "CFBundleExecutable")?);
    if !executable.is_file() {
        return Err("The bundle executable is missing".into());
    }

    let info = checked(Command::new("/usr/bin/file").arg("-b").arg(executable))?;
    let info = String::from_utf8_lossy(&info);
    let architectures = [
        ("arm64", Architecture::Arm64, "arm64"),
        ("x86_64", Architecture::X86_64, "x86_64"),
        ("PowerPC", Architecture::PowerPC, "PowerPC"),
    ]
    .into_iter()
    .filter_map(|(needle, _, label)| info.contains(needle).then_some(label))
    .collect::<Vec<_>>();

    let quarantined = is_quarantined(&bundle)?;
    let (signature, signing_details) = signature(&bundle)?;
    let name = bundle.file_name().unwrap_or_default().to_string_lossy();
    Ok(json!({
        "path": bundle,
        "name": name,
        "architectures": architectures,
        "quarantined": quarantined,
        "signature": signature,
        "signingDetails": signing_details,
    }))
}

fn is_quarantined(bundle: &Path) -> Result<bool, String> {
    let attrs = checked(Command::new("/usr/bin/xattr").arg(bundle))?;
    Ok(String::from_utf8_lossy(&attrs)
        .lines()
        .any(|line| line == "com.apple.quarantine"))
}

fn signature(bundle: &Path) -> Result<(&'static str, String), String> {
    let output = Command::new("/usr/bin/codesign")
        .env("LC_ALL", "C")
        .args(["-dv", "--verbose=2"])
        .arg(bundle)
        .output()
        .map_err(|err| err.to_string())?;
    let details = String::from_utf8_lossy(&output.stderr).trim().to_owned();
    let status = if output.status.success() {
        "signed"
    } else if details.ends_with(": code object is not signed at all") {
        "unsigned"
    } else {
        "unknown"
    };
    Ok((status, details))
}

pub(crate) fn remove_quarantine(path: &str) -> Result<Json, String> {
    let bundle = app_bundle(path)?;
    if signature(&bundle)?.0 != "unsigned" {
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

pub(crate) fn latest_app() -> Result<Json, String> {
    use objc2_foundation::{NSArray, NSDate, NSString, NSURL, NSURLAddedToDirectoryDateKey};
    use std::time::UNIX_EPOCH;

    fn added(path: &Path) -> Option<f64> {
        let url = NSURL::fileURLWithPath(&NSString::from_str(path.to_str()?));
        // Foundation owns this immutable resource key.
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
    }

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
            if path.extension().is_some_and(|ext| ext == "app") {
                if entry.file_type().is_dir() {
                    entries.skip_current_dir();
                }
                if !path.is_dir() {
                    continue;
                }
                let date = added(path).or_else(|| {
                    Some(
                        path.metadata()
                            .ok()?
                            .created()
                            .ok()?
                            .duration_since(UNIX_EPOCH)
                            .ok()?
                            .as_secs_f64(),
                    )
                });
                candidates.push((date.unwrap_or(f64::NEG_INFINITY), entry.into_path()));
            }
        }
    }
    candidates.sort_unstable_by(|left, right| {
        right
            .0
            .total_cmp(&left.0)
            .then_with(|| left.1.cmp(&right.1))
    });
    Ok(candidates
        .into_iter()
        .find_map(|(_, path)| inspect(path.to_str()?).ok())
        .unwrap_or(Json::Null))
}

fn home() -> Result<PathBuf, String> {
    std::env::var_os("HOME")
        .map(PathBuf::from)
        .ok_or_else(|| "Home directory unavailable".into())
}

pub(crate) fn extract_icon(path: &str) -> Result<Json, String> {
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
    let mut owns_iconset = false;
    let result = (|| -> io::Result<()> {
        io::copy(&mut source, &mut output)?;
        fs::create_dir(&iconset)?;
        owns_iconset = true;
        for entry in fs::read_dir(converted)? {
            let entry = entry?;
            fs::copy(entry.path(), iconset.join(entry.file_name()))?;
        }
        Ok(())
    })();
    if let Err(err) = result {
        let _ = fs::remove_file(&icns);
        if owns_iconset {
            let _ = fs::remove_dir_all(&iconset);
        }
        return Err(err.to_string());
    }
    Ok(json!({ "icns": icns, "iconset": iconset }))
}

fn folder(id: &str) -> Result<PathBuf, String> {
    match id {
        "wallpapers" => Ok("/System/Library/Desktop Pictures".into()),
        "dynamic" => Ok("/Library/Application Support/com.apple.idleassetsd/Customer".into()),
        "recordings" => {
            Ok(home()?
                .join("Library/Group Containers/group.com.apple.VoiceMemos.shared/Recordings"))
        }
        _ => Err("Unknown folder".into()),
    }
}

pub(crate) fn folder_info(id: &str) -> Result<Json, String> {
    let path = folder(id)?;
    if !path.try_exists().map_err(|err| err.to_string())? {
        return Ok(json!({ "path": path, "bytes": null, "complete": false }));
    }
    let mut bytes = 0u64;
    let mut complete = true;
    for entry in WalkDir::new(&path) {
        match entry.and_then(|entry| entry.metadata()) {
            Ok(metadata) if metadata.is_file() => bytes = bytes.saturating_add(metadata.len()),
            Ok(_) => {}
            Err(_) => complete = false,
        }
    }
    Ok(json!({ "path": path, "bytes": bytes, "complete": complete }))
}

pub(crate) fn open_folder(id: &str) -> Result<(), String> {
    checked(Command::new("/usr/bin/open").arg(folder(id)?)).map(drop)
}

pub(crate) fn read_accent_color() -> Result<Json, String> {
    let values = super::settings::domain("NSGlobalDomain")?;
    let hardware = values
        .get("NSColorSimulateHardwareAccent")
        .and_then(Value::as_boolean)
        == Some(true);
    if hardware
        && let Some(number) = values
            .get("NSColorSimulatedHardwareEnclosureNumber")
            .and_then(Value::as_signed_integer)
        && (3..=17).contains(&number)
    {
        return Ok(json!({ "number": number, "hardware": true }));
    }
    let number = values
        .get("AppleAccentColor")
        .and_then(Value::as_signed_integer)
        .unwrap_or(-2);
    Ok(json!({ "number": number, "hardware": false }))
}

pub(crate) fn accent_color(number: i32, hardware: bool) -> Result<(), String> {
    fn write(key: &str, flag: &str, value: &str) -> Result<(), String> {
        checked(Command::new("/usr/bin/defaults").args(["write", "-g", key, flag, value])).map(drop)
    }
    fn delete(key: &str) -> Result<(), String> {
        if super::settings::domain("NSGlobalDomain")?.contains_key(key) {
            checked(Command::new("/usr/bin/defaults").args(["delete", "-g", key]))?;
        }
        Ok(())
    }
    if hardware && (3..=17).contains(&number) {
        delete("AppleAccentColor")?;
        write(
            "NSColorSimulatedHardwareEnclosureNumber",
            "-int",
            &number.to_string(),
        )?;
        write("NSColorSimulateHardwareAccent", "-bool", "true")
    } else if !hardware && (-2..=6).contains(&number) {
        write("AppleAccentColor", "-int", &number.to_string())?;
        delete("NSColorSimulateHardwareAccent")?;
        delete("NSColorSimulatedHardwareEnclosureNumber")
    } else {
        Err("Unknown accent color".into())
    }
}

pub(crate) fn macos_major() -> Result<u32, String> {
    let version = checked(Command::new("/usr/bin/sw_vers").arg("-productVersion"))?;
    String::from_utf8_lossy(&version)
        .trim()
        .split('.')
        .next()
        .and_then(|major| major.parse().ok())
        .ok_or_else(|| "Unknown macOS version".into())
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
            "/usr/bin/defaults write {INDICATOR_DOMAIN} {INDICATOR_FLAG} -dict-add Enabled '<false/>'"
        ),
    ]
}

pub(crate) fn indicator() -> Result<Json, String> {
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
                        .map(|enabled| if enabled { "shown" } else { "hidden" })
                        .unwrap_or("unknown")
                })
                .unwrap_or("system")
        }
        Err(err) if err.kind() == io::ErrorKind::NotFound => "system",
        Err(_) => "unknown",
    };
    Ok(json!({ "available": indicator_available(), "overrideState": override_state }))
}

pub(crate) fn indicator_commands_text() -> String {
    indicator_commands()
        .map(|line| format!("sudo {line}"))
        .join(" &&\n")
}

pub(crate) fn hide_indicator() -> Result<Json, String> {
    if !indicator_available() {
        return Err("This macOS build does not expose the app control indicator flag".into());
    }
    let command = indicator_commands().join(" && ");
    let script = format!("do shell script \"{command}\" with administrator privileges");
    checked(Command::new("/usr/bin/osascript").args(["-e", &script]))?;
    let current = indicator()?;
    if current["overrideState"] != "hidden" {
        return Err("Unable to confirm the menu bar indicator override".into());
    }
    Ok(current)
}

pub(crate) type PickerResult = Result<Option<String>, String>;

pub(crate) fn begin_choose_path(
    directory: bool,
    answer: futures_channel::oneshot::Sender<PickerResult>,
) -> Result<(), String> {
    use block2::RcBlock;
    use objc2::MainThreadMarker;
    use objc2_app_kit::{
        NSApplication, NSModalResponse, NSModalResponseCancel, NSModalResponseOK, NSOpenPanel,
    };
    use objc2_foundation::NSArray;
    use objc2_uniform_type_identifiers::UTTypeApplicationBundle;
    use std::cell::Cell;

    let main = MainThreadMarker::new().ok_or("The file picker requires the macOS main thread")?;
    let app = NSApplication::sharedApplication(main);
    let panel = NSOpenPanel::openPanel(main);
    panel.setCanChooseFiles(!directory);
    panel.setCanChooseDirectories(directory);
    panel.setAllowsMultipleSelection(false);
    panel.setTreatsFilePackagesAsDirectories(false);
    if !directory {
        // The system owns this immutable constant for the application's lifetime.
        panel.setAllowedContentTypes(&NSArray::from_slice(&[unsafe { UTTypeApplicationBundle }]));
    }
    let answer = Cell::new(Some(answer));
    let selected = panel.clone();
    let completion = RcBlock::new(move |response: NSModalResponse| {
        let result = match response {
            value if value == NSModalResponseOK => Ok(selected
                .URL()
                .and_then(|url| url.path())
                .map(|path| path.to_string())),
            value if value == NSModalResponseCancel => Ok(None),
            _ => Err("Unable to show the macOS file picker".into()),
        };
        selected.orderOut(None);
        if let Some(answer) = answer.take() {
            let _ = answer.send(result);
        }
    });
    if let Some(window) = app.keyWindow().or_else(|| app.mainWindow()) {
        panel.beginSheetModalForWindow_completionHandler(&window, &completion);
    } else {
        panel.beginWithCompletionHandler(&completion);
    }
    Ok(())
}
