use std::{io::Cursor, process::Command, sync::Mutex};

use plist::Value;
use serde_json::{Value as Json, json};

use super::{
    tools,
    util::{checked, get_battery_info},
};

static NVRAM_WRITE: Mutex<()> = Mutex::new(());

fn read_nvram_value(key: &str) -> Result<Option<u8>, String> {
    let output = Command::new("/usr/sbin/nvram")
        .args(["-x", key])
        .output()
        .map_err(|err| err.to_string())?;
    if !output.status.success() {
        let reason = String::from_utf8_lossy(&output.stderr);
        return if reason.contains("data was not found") {
            Ok(None)
        } else {
            Err(reason.trim().into())
        };
    }
    let values = Value::from_reader(Cursor::new(output.stdout)).map_err(|err| err.to_string())?;
    let value = values
        .as_dictionary()
        .and_then(|dict| dict.get(key))
        .ok_or("Missing NVRAM value")?;
    if let Some([byte]) = value.as_data() {
        return Ok(Some(*byte));
    }
    if let Some(value) = value.as_string()
        && let Ok(byte) = u8::from_str_radix(value.trim_start_matches('%'), 16)
    {
        return Ok(Some(byte));
    }
    Err(format!("Unexpected NVRAM value for {key}"))
}

fn supports_auto_boot() -> Result<bool, String> {
    let major = tools::macos_major()?;
    let arm = checked(Command::new("/usr/sbin/sysctl").args(["-n", "hw.optional.arm64"]))
        .is_ok_and(|bytes| String::from_utf8_lossy(&bytes).trim() == "1");
    Ok(arm && major >= 15 && get_battery_info().is_some())
}

pub(crate) fn read() -> Result<Json, String> {
    let supported = supports_auto_boot()?;
    let auto = if supported {
        read_nvram_value("BootPreference")?
    } else {
        None
    };
    Ok(
        json!({ "autoSupported": supported, "auto": auto, "mute": read_nvram_value("StartupMute")? }),
    )
}

pub(crate) fn apply(action: &str, expected: Option<u8>, value: Option<u8>) -> Result<Json, String> {
    let _guard = NVRAM_WRITE.lock().map_err(|err| err.to_string())?;
    let command = match (action, value) {
        ("auto", None) => "/usr/sbin/nvram -d BootPreference",
        ("auto", Some(0)) => "/usr/sbin/nvram BootPreference=%00",
        ("auto", Some(1)) => "/usr/sbin/nvram BootPreference=%01",
        ("auto", Some(2)) => "/usr/sbin/nvram BootPreference=%02",
        ("mute", Some(0)) => "/usr/sbin/nvram StartupMute=%00",
        ("mute", Some(1)) => "/usr/sbin/nvram StartupMute=%01",
        _ => return Err("Unknown startup action".into()),
    };
    let key = if action == "auto" {
        if !supports_auto_boot()? {
            return Err(
                "Automatic startup options require an Apple silicon laptop and macOS 15 or later"
                    .into(),
            );
        }
        "BootPreference"
    } else {
        "StartupMute"
    };
    let current = read_nvram_value(key)?;
    if current != expected {
        return Err(format!("{key} changed outside Nook"));
    }
    if current != value {
        let script = format!("do shell script \"{command}\" with administrator privileges");
        let output = Command::new("/usr/bin/osascript")
            .args(["-e", &script])
            .output()
            .map_err(|err| err.to_string())?;
        if !output.status.success() {
            let reason = String::from_utf8_lossy(&output.stderr);
            if reason.trim_end().ends_with("(-128)") {
                return Err("Authorization cancelled".into());
            }
            return Err(reason.trim().into());
        }
        if read_nvram_value(key)? != value {
            return Err(format!("Unable to confirm {key} after writing"));
        }
    }
    read()
}
