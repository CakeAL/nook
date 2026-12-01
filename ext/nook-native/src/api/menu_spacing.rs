use std::sync::Mutex;

use objc2_core_foundation::{
    CFArray, CFDictionary, CFNumber, CFPreferencesCopyValue, CFPreferencesSetMultiple,
    CFPreferencesSynchronize, CFString, kCFPreferencesAnyApplication, kCFPreferencesAnyHost,
    kCFPreferencesCurrentHost, kCFPreferencesCurrentUser,
};
use objc2_foundation::NSProcessInfo;
use serde_json::{Value as Json, json};

const KEYS: [&str; 2] = ["NSStatusItemSpacing", "NSStatusItemSelectionPadding"];
static WRITE: Mutex<()> = Mutex::new(());
type Pair = [Option<i64>; 2];

fn supported() -> bool {
    let version = NSProcessInfo::processInfo().operatingSystemVersion();
    (version.majorVersion, version.minorVersion) >= (27, 3)
}

fn read_pair(app: &CFString, host: &CFString) -> Result<Pair, String> {
    // Core Foundation owns this current-user selector.
    let user = unsafe { kCFPreferencesCurrentUser };
    if !CFPreferencesSynchronize(app, user, host) {
        return Err("Could not read the menu bar spacing preferences".into());
    }
    let mut pair = [None; 2];
    for (value, key) in pair.iter_mut().zip(KEYS) {
        if let Some(raw) = CFPreferencesCopyValue(&CFString::from_str(key), app, user, host) {
            *value = Some(
                raw.downcast_ref::<CFNumber>()
                    .filter(|number| !number.is_float_type())
                    .and_then(CFNumber::as_i64)
                    .ok_or_else(|| format!("Unexpected preference type for {key}"))?,
            );
        }
    }
    Ok(pair)
}

pub(crate) fn read() -> Result<Json, String> {
    if !supported() {
        return Ok(json!({ "supported": false }));
    }
    // Core Foundation owns both host selectors.
    let (app, current_host, any_host) = unsafe {
        (
            kCFPreferencesAnyApplication,
            kCFPreferencesCurrentHost,
            kCFPreferencesAnyHost,
        )
    };
    let host = read_pair(app, current_host)?;
    let shared = read_pair(app, any_host)?;
    let preset = match host {
        [None, None] => "system",
        [Some(8), Some(8)] => "compact",
        [Some(4), Some(4)] => "tighter",
        _ => "custom",
    };
    Ok(json!({
        "supported": true,
        "preset": preset,
        "host": host,
        "hasSharedOverrides": shared.iter().any(Option::is_some),
    }))
}

pub(crate) fn apply(preset: &str, expected: Json) -> Result<Json, String> {
    if !supported() {
        return Err("Menu bar spacing requires macOS 27.3 or later".into());
    }
    let value = match preset {
        "system" => None,
        "compact" => Some(8),
        "tighter" => Some(4),
        _ => return Err("Unknown menu bar spacing preset".into()),
    };
    let expected: Pair = serde_json::from_value(expected).map_err(|err| err.to_string())?;
    let _guard = WRITE.lock().map_err(|err| err.to_string())?;
    // Core Foundation owns these immutable domain selectors.
    let (app, host) = unsafe { (kCFPreferencesAnyApplication, kCFPreferencesCurrentHost) };
    if read_pair(app, host)? != expected {
        return Err("Menu bar spacing changed outside Nook".into());
    }
    write_pair(app, host, value)?;
    read()
}

fn write_pair(app: &CFString, host: &CFString, value: Option<i64>) -> Result<(), String> {
    // Core Foundation owns this current-user selector.
    let user = unsafe { kCFPreferencesCurrentUser };
    let keys = KEYS.map(CFString::from_str);
    let keys = [&*keys[0], &*keys[1]];

    // Both preferences change together in a single domain update.
    // The dictionary has string keys and number values, and the array has string keys.
    unsafe {
        if let Some(value) = value {
            let number = CFNumber::new_i64(value);
            let changes = CFDictionary::from_slices(&keys, &[&*number, &*number]);
            CFPreferencesSetMultiple(Some(changes.as_opaque()), None, app, user, host);
        } else {
            let removals = CFArray::from_objects(&keys);
            CFPreferencesSetMultiple(None, Some(removals.as_opaque()), app, user, host);
        }
    }
    if !CFPreferencesSynchronize(app, user, host) || read_pair(app, host)? != [value; 2] {
        return Err("Could not confirm the new menu bar spacing preferences".into());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn spacing_writes_and_clears_both_host_keys() {
        let temporary = tempfile::tempdir().unwrap();
        let suffix = temporary.path().file_name().unwrap().to_str().unwrap();
        let app = CFString::from_str(&format!("com.cakeal.nook.spacing-test{suffix}"));
        // The simulated app domain isolates this test from system-wide preferences.
        let host = unsafe { kCFPreferencesCurrentHost };
        assert_eq!(read_pair(&app, host).unwrap(), [None, None]);
        let result = (|| {
            write_pair(&app, host, Some(8))?;
            let compact = read_pair(&app, host)?;
            write_pair(&app, host, Some(4))?;
            Ok::<_, String>((compact, read_pair(&app, host)?))
        })();
        write_pair(&app, host, None).unwrap();
        assert_eq!(result.unwrap(), ([Some(8), Some(8)], [Some(4), Some(4)]));
        assert_eq!(read_pair(&app, host).unwrap(), [None, None]);
    }
}
