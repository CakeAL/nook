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

fn read_pair(host: &CFString) -> Result<Pair, String> {
    // These immutable constants designate the current user's global domain.
    let (app, user) = unsafe { (kCFPreferencesAnyApplication, kCFPreferencesCurrentUser) };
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
    let (current_host, any_host) = unsafe { (kCFPreferencesCurrentHost, kCFPreferencesAnyHost) };
    let host = read_pair(current_host)?;
    let shared = read_pair(any_host)?;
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
    let (app, user, host) = unsafe {
        (
            kCFPreferencesAnyApplication,
            kCFPreferencesCurrentUser,
            kCFPreferencesCurrentHost,
        )
    };
    let current = read_pair(host)?;
    if current != expected {
        return Err("Menu bar spacing changed outside Nook".into());
    }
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
    if !CFPreferencesSynchronize(app, user, host) || read_pair(host)? != [value; 2] {
        return Err("Could not confirm the new menu bar spacing preferences".into());
    }
    read()
}
