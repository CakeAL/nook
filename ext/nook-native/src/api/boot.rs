use std::{
    io::Cursor,
    process::Command,
    sync::{Mutex, OnceLock},
};

use plist::Value;

use super::{
    entity::{BootAction, BootOptions},
    tools,
    util::{checked, get_battery_info, run_privileged},
};

static NVRAM_WRITE: Mutex<()> = Mutex::new(());

fn parse_nvram_plist(key: &str, bytes: &[u8]) -> Result<u8, String> {
    let values = Value::from_reader(Cursor::new(bytes)).map_err(|err| err.to_string())?;
    let value = values
        .as_dictionary()
        .and_then(|dict| dict.get(key))
        .ok_or("Missing NVRAM value")?;
    if let Some([byte]) = value.as_data() {
        return Ok(*byte);
    }
    if let Some(value) = value.as_string()
        && let Ok(byte) = u8::from_str_radix(value.trim_start_matches('%'), 16)
    {
        return Ok(byte);
    }
    Err(format!("Unexpected NVRAM value for {key}"))
}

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
    parse_nvram_plist(key, &output.stdout).map(Some)
}

fn supports_auto_boot() -> Result<bool, String> {
    static SUPPORTED: OnceLock<Result<bool, String>> = OnceLock::new();
    SUPPORTED
        .get_or_init(|| {
            let major = tools::macos_major()?;
            let arm = checked(Command::new("/usr/sbin/sysctl").args(["-n", "hw.optional.arm64"]))
                .is_ok_and(|bytes| String::from_utf8_lossy(&bytes).trim() == "1");
            Ok(arm && major >= 15 && get_battery_info().is_some())
        })
        .clone()
}

pub(crate) fn read() -> Result<BootOptions, String> {
    let auto_supported = supports_auto_boot()?;
    let auto = if auto_supported {
        read_nvram_value("BootPreference")?.map(u16::from)
    } else {
        None
    };
    Ok(BootOptions {
        auto_supported,
        auto,
        mute: read_nvram_value("StartupMute")?.map(u16::from),
    })
}

pub(crate) fn apply(
    action: BootAction,
    expected: Option<u8>,
    value: Option<u8>,
) -> Result<BootOptions, String> {
    let _guard = NVRAM_WRITE.lock().map_err(|err| err.to_string())?;
    let command = match (action, value) {
        (BootAction::Auto, None) => "/usr/sbin/nvram -d BootPreference",
        (BootAction::Auto, Some(0)) => "/usr/sbin/nvram BootPreference=%00",
        (BootAction::Auto, Some(1)) => "/usr/sbin/nvram BootPreference=%01",
        (BootAction::Auto, Some(2)) => "/usr/sbin/nvram BootPreference=%02",
        (BootAction::Mute, Some(0)) => "/usr/sbin/nvram StartupMute=%00",
        (BootAction::Mute, Some(1)) => "/usr/sbin/nvram StartupMute=%01",
        _ => return Err("Unknown startup action".into()),
    };
    let key = match action {
        BootAction::Auto => {
            if !supports_auto_boot()? {
                return Err(
                    "Automatic startup options require an Apple silicon laptop and macOS 15 or later"
                        .into(),
                );
            }
            "BootPreference"
        }
        BootAction::Mute => "StartupMute",
    };
    let current = read_nvram_value(key)?;
    if current != expected {
        return Err(format!("{key} changed outside Nook"));
    }
    if current != value {
        run_privileged(command)?;
        if read_nvram_value(key)? != value {
            return Err(format!("Unable to confirm {key} after writing"));
        }
    }
    read()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_nvram_binary_and_percent_hex_plists() {
        let data_plist = br#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict><key>BootPreference</key><data>Ag==</data></dict></plist>"#;
        assert_eq!(
            parse_nvram_plist("BootPreference", data_plist).unwrap(),
            2
        );

        let string_plist = br#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict><key>StartupMute</key><string>%01</string></dict></plist>"#;
        assert_eq!(parse_nvram_plist("StartupMute", string_plist).unwrap(), 1);
    }
}
