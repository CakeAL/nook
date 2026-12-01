use std::{
    collections::{BTreeMap, BTreeSet},
    io::Cursor,
    path::Path,
    process::Command,
    sync::Mutex,
};

use plist::{Dictionary, Value};
use serde::{Deserialize, Serialize};
use serde_json::{Value as Json, json};

use super::util::checked;

const CAPTURE: &str = "com.apple.screencapture";
const DOCK: &str = "com.apple.dock";
const FINDER: &str = "com.apple.finder";
const DESKTOP_SERVICES: &str = "com.apple.desktopservices";
const GLOBAL: &str = "NSGlobalDomain";
static WRITES: Mutex<()> = Mutex::new(());

#[derive(Clone, Copy)]
enum Kind {
    Directory,
    Text,
    Choice(&'static [&'static str]),
    Flag,
    Seconds,
}

#[derive(Clone, Copy)]
struct Setting<'a> {
    id: &'static str,
    domain: &'a str,
    key: &'static str,
    kind: Kind,
}

macro_rules! setting {
    ($id:literal, $domain:ident, $key:literal, $kind:expr) => {
        Setting {
            id: $id,
            domain: $domain,
            key: $key,
            kind: $kind,
        }
    };
}

const SCREENSHOT_SETTINGS: [Setting<'static>; 8] = [
    setting!("location", CAPTURE, "location", Kind::Directory),
    setting!("name", CAPTURE, "name", Kind::Text),
    setting!(
        "format",
        CAPTURE,
        "type",
        Kind::Choice(&["png", "jpg", "bmp", "gif", "pdf", "tiff", "heic"])
    ),
    setting!("shadow", CAPTURE, "disable-shadow", Kind::Flag),
    setting!("date", CAPTURE, "include-date", Kind::Flag),
    setting!("thumbnail", CAPTURE, "show-thumbnail", Kind::Flag),
    setting!("cursor", CAPTURE, "showsCursor", Kind::Flag),
    setting!("hdr", CAPTURE, "captureHDR", Kind::Flag),
];
const MODERN_SCREENSHOT_SETTINGS: [Setting<'static>; 8] = {
    let mut settings = SCREENSHOT_SETTINGS;
    settings[0].key = "location-screenshot";
    settings
};

const DOCK_SETTINGS: &[Setting<'static>] = &[
    setting!("scroll", DOCK, "scroll-to-open", Kind::Flag),
    setting!("highlight", DOCK, "mouse-over-hilite-stack", Kind::Flag),
    setting!("sizeLock", DOCK, "size-immutable", Kind::Flag),
    setting!(
        "minimize",
        DOCK,
        "mineffect",
        Kind::Choice(&["genie", "scale", "suck"])
    ),
    setting!("animation", DOCK, "autohide-time-modifier", Kind::Seconds),
    setting!("delay", DOCK, "autohide-delay", Kind::Seconds),
];
const FINDER_SETTINGS: &[Setting<'static>] = &[
    setting!("pathBar", FINDER, "ShowPathbar", Kind::Flag),
    setting!("statusBar", FINDER, "ShowStatusBar", Kind::Flag),
    setting!("extensions", GLOBAL, "AppleShowAllExtensions", Kind::Flag),
    setting!("hiddenFiles", FINDER, "AppleShowAllFiles", Kind::Flag),
    setting!(
        "fullPathInTitle",
        FINDER,
        "_FXShowPosixPathInTitle",
        Kind::Flag
    ),
    setting!("quitFinder", FINDER, "QuitMenuItem", Kind::Flag),
    setting!(
        "preventNetworkStores",
        DESKTOP_SERVICES,
        "DSDontWriteNetworkStores",
        Kind::Flag
    ),
];

pub(crate) fn domain(name: &str) -> Result<Dictionary, String> {
    let bytes = checked(Command::new("/usr/bin/defaults").args(["export", name, "-"]))?;
    match Value::from_reader(Cursor::new(bytes)).map_err(|err| err.to_string())? {
        Value::Dictionary(values) => Ok(values),
        _ => Err(format!("Invalid preference domain {name}")),
    }
}

fn token(value: Option<&Value>) -> Result<Option<String>, String> {
    value
        .map(|value| {
            let mut bytes = Vec::new();
            value
                .to_writer_xml(&mut bytes)
                .map_err(|err| err.to_string())?;
            String::from_utf8(bytes).map_err(|err| err.to_string())
        })
        .transpose()
}

impl Kind {
    fn display(self, raw: &Value) -> Option<Json> {
        match self {
            Self::Directory | Self::Text | Self::Choice(_) => raw.as_string().map(|v| json!(v)),
            Self::Flag => raw.as_boolean().map(|v| json!(v)),
            Self::Seconds => {
                let seconds = raw
                    .as_real()
                    .or_else(|| raw.as_signed_integer().map(|v| v as f64))?;
                seconds.is_finite().then(|| json!(seconds * 1000.0))
            }
        }
    }

    fn parse(self, value: Json) -> Result<Option<Value>, String> {
        if value.is_null() {
            return Ok(None);
        }
        let raw = match self {
            Self::Flag => value.as_bool().map(Value::Boolean),
            Self::Seconds => value
                .as_f64()
                .filter(|v| *v >= 0.0 && v.is_finite())
                .map(|v| Value::Real(v / 1000.0)),
            Self::Choice(options) => value
                .as_str()
                .filter(|v| options.contains(v))
                .map(|v| Value::String(v.to_owned())),
            Self::Directory => value
                .as_str()
                .filter(|v| Path::new(v).is_absolute() && Path::new(v).is_dir())
                .map(|v| Value::String(v.to_owned())),
            Self::Text => value
                .as_str()
                .filter(|v| !v.trim().is_empty() && !v.contains(['/', '\0']))
                .map(|v| Value::String(v.to_owned())),
        };
        raw.map(Some)
            .ok_or_else(|| "Invalid setting value".to_owned())
    }
}

#[derive(Serialize)]
struct Field {
    value: Json,
    token: Option<String>,
    invalid: bool,
    available: bool,
}

fn read_fields(
    settings: &[Setting],
    hdr_available: bool,
) -> Result<BTreeMap<&'static str, Field>, String> {
    let mut domains = BTreeMap::new();
    let mut fields = BTreeMap::new();
    for setting in settings {
        if !domains.contains_key(setting.domain) {
            domains.insert(setting.domain, domain(setting.domain)?);
        }
        let raw = domains[setting.domain].get(setting.key);
        let value = raw.and_then(|raw| setting.kind.display(raw));
        fields.insert(
            setting.id,
            Field {
                invalid: raw.is_some() && value.is_none(),
                available: setting.id != "hdr" || hdr_available,
                value: value.unwrap_or(Json::Null),
                token: token(raw)?,
            },
        );
    }
    Ok(fields)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Edit {
    id: String,
    expected: Option<String>,
    value: Json,
    #[serde(default)]
    restore_token: Option<String>,
}

struct Change<'a> {
    setting: &'a Setting<'a>,
    expected: Option<String>,
    value: Option<Value>,
}

fn plan<'a>(settings: &'a [Setting<'a>], edits: Vec<Edit>) -> Result<Vec<Change<'a>>, String> {
    let mut seen = BTreeSet::new();
    edits
        .into_iter()
        .map(|edit| {
            let setting = settings
                .iter()
                .find(|setting| setting.id == edit.id)
                .ok_or_else(|| format!("Unknown setting {}", edit.id))?;
            if !seen.insert(setting.id) {
                return Err(format!("Duplicate setting {}", setting.id));
            }
            let value = if let Some(original) = edit.restore_token {
                let raw =
                    Value::from_reader(Cursor::new(original)).map_err(|err| err.to_string())?;
                if setting.kind.display(&raw).is_none() {
                    return Err(format!("Unsupported original type for {}", setting.key));
                }
                Some(raw)
            } else {
                setting
                    .kind
                    .parse(edit.value)
                    .map_err(|error| format!("{}: {error}", setting.key))?
            };
            if setting.id == "hdr"
                && value == Some(Value::Boolean(true))
                && super::tools::macos_major()? < 26
            {
                return Err("HDR capture requires macOS 26 or later".into());
            }
            Ok(Change {
                setting,
                expected: edit.expected,
                value,
            })
        })
        .collect()
}

fn arguments(setting: &Setting, value: Option<&Value>) -> Result<Vec<String>, String> {
    let Some(value) = value else {
        return Ok(["delete", setting.domain, setting.key]
            .map(str::to_owned)
            .to_vec());
    };
    let (flag, value) = match value {
        Value::String(v) => ("-string", v.clone()),
        Value::Boolean(v) => ("-bool", v.to_string()),
        Value::Real(v) => ("-float", v.to_string()),
        Value::Integer(v) => ("-int", v.to_string()),
        _ => return Err(format!("Unsupported preference type for {}", setting.key)),
    };
    let mut args = ["write", setting.domain, setting.key, flag]
        .map(str::to_owned)
        .to_vec();
    args.push(value);
    Ok(args)
}

fn write(setting: &Setting, value: Option<&Value>) -> Result<(), String> {
    checked(Command::new("/usr/bin/defaults").args(arguments(setting, value)?)).map(drop)
}

fn command_line(args: Vec<String>) -> String {
    let mut words = vec!["/usr/bin/defaults".to_owned()];
    words.extend(args.into_iter().map(|arg| {
        if !arg.is_empty()
            && arg
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || b"/._-".contains(&byte))
        {
            arg
        } else {
            format!("'{}'", arg.replace('\'', "'\\''"))
        }
    }));
    words.join(" ")
}

fn existing(setting: &Setting) -> Result<Option<String>, String> {
    token(domain(setting.domain)?.get(setting.key))
}

fn apply(changes: Vec<Change<'_>>, refresh: Option<&str>) -> Result<Json, String> {
    let _guard = WRITES.lock().map_err(|err| err.to_string())?;
    let mut results = Vec::new();
    let mut wrote = false;
    for change in changes {
        let id = change.setting.id;
        let result = (|| {
            let current = existing(change.setting)?;
            if current != change.expected {
                return Ok(json!({ "id": id, "status": "conflict" }));
            }
            let target = token(change.value.as_ref())?;
            if current == target {
                return Ok(json!({ "id": id, "status": "unchanged" }));
            }
            write(change.setting, change.value.as_ref())?;
            wrote = true;
            // Undo applies only if the exact value written here is still present.
            match existing(change.setting) {
                Ok(after) if after == target => Ok(json!({ "id": id, "status": "saved", "after": after })),
                Ok(_) => Ok(json!({ "id": id, "status": "unconfirmed", "error": "Readback differs from the expected value" })),
                Err(error) => Ok(json!({ "id": id, "status": "unconfirmed", "error": error })),
            }
        })()
        .unwrap_or_else(|error: String| json!({ "id": id, "status": "failed", "error": error }));
        results.push(result);
    }
    let refresh_error = if wrote {
        refresh.and_then(|process| refresh_process(process).err())
    } else {
        None
    };
    Ok(json!({ "results": results, "refreshError": refresh_error }))
}

fn refresh_process(process: &str) -> Result<(), String> {
    checked(Command::new("/usr/bin/killall").arg(process)).map(drop)
}

fn group(name: &str) -> Result<(&'static [Setting<'static>], Option<&'static str>), String> {
    match name {
        "screenshot" => {
            let settings = if super::tools::macos_major()? >= 27 {
                &MODERN_SCREENSHOT_SETTINGS
            } else {
                &SCREENSHOT_SETTINGS
            };
            Ok((settings, Some("SystemUIServer")))
        }
        "dock" => Ok((DOCK_SETTINGS, Some("Dock"))),
        "finder" => Ok((FINDER_SETTINGS, Some("Finder"))),
        _ => Err(format!("Unknown setting group {name}")),
    }
}

pub(crate) fn read(name: &str) -> Result<Json, String> {
    let (settings, _) = group(name)?;
    let hdr_available = name != "screenshot" || super::tools::macos_major()? >= 26;
    serde_json::to_value(read_fields(settings, hdr_available)?).map_err(|err| err.to_string())
}

pub(crate) fn preview(name: &str, edits: Json) -> Result<Json, String> {
    let (settings, refresh) = group(name)?;
    let changes = plan(
        settings,
        serde_json::from_value(edits).map_err(|err| err.to_string())?,
    )?;
    let entries = changes
        .into_iter()
        .map(|change| {
            let setting = change.setting;
            let command = command_line(arguments(setting, change.value.as_ref())?);
            Ok(json!({
                "id": setting.id,
                "domain": setting.domain,
                "key": setting.key,
                "value": change.value.as_ref().and_then(|value| setting.kind.display(value)),
                "command": command,
            }))
        })
        .collect::<Result<Vec<_>, String>>()?;
    Ok(json!({ "entries": entries, "refresh": refresh }))
}

pub(crate) fn execute(name: &str, edits: Json, refresh_now: bool) -> Result<Json, String> {
    let (settings, refresh) = group(name)?;
    let changes = plan(
        settings,
        serde_json::from_value(edits).map_err(|err| err.to_string())?,
    )?;
    apply(changes, if refresh_now { refresh } else { None })
}

pub(crate) fn refresh(name: &str) -> Result<(), String> {
    if let Some(process) = group(name)?.1 {
        refresh_process(process)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn defaults_roundtrip_and_partial_conflict() {
        let directory = tempfile::tempdir().unwrap();
        // An absolute defaults domain is a scratch plist. User settings remain untouched.
        let domain = directory.path().join("Preferences");
        let domain = domain.to_str().unwrap();
        let path = Setting {
            domain,
            id: "path",
            key: "location",
            kind: Kind::Text,
        };
        let flag = Setting {
            domain,
            id: "flag",
            key: "include-date",
            kind: Kind::Flag,
        };
        assert_eq!(existing(&flag).unwrap(), None);
        let initial = apply(
            vec![
                Change {
                    setting: &path,
                    expected: None,
                    value: Some(Value::String("/tmp/With Spaces".into())),
                },
                Change {
                    setting: &flag,
                    expected: None,
                    value: Some(Value::Boolean(false)),
                },
            ],
            None,
        )
        .unwrap();
        assert_eq!(initial["results"][0]["status"], "saved");
        assert_eq!(initial["results"][1]["status"], "saved");
        assert_eq!(
            super::domain(domain).unwrap()["location"].as_string(),
            Some("/tmp/With Spaces")
        );
        assert_eq!(
            super::domain(domain).unwrap()["include-date"].as_boolean(),
            Some(false)
        );
        let outcome = apply(
            vec![
                Change {
                    setting: &flag,
                    expected: None,
                    value: Some(Value::Boolean(true)),
                },
                Change {
                    setting: &path,
                    expected: existing(&path).unwrap(),
                    value: None,
                },
            ],
            None,
        )
        .unwrap();
        assert_eq!(outcome["results"][0]["status"], "conflict");
        assert_eq!(outcome["results"][1]["status"], "saved");
        assert_eq!(existing(&path).unwrap(), None);
        assert!(existing(&flag).unwrap().is_some());
    }
}
