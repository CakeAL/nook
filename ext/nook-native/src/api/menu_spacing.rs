#[cfg(target_os = "macos")]
mod macos {
    use std::sync::Mutex;

    use objc2_core_foundation::{
        CFArray, CFDictionary, CFNumber, CFPreferencesCopyValue, CFPreferencesSetMultiple,
        CFPreferencesSynchronize, CFString, kCFPreferencesAnyApplication, kCFPreferencesAnyHost,
        kCFPreferencesCurrentHost, kCFPreferencesCurrentUser,
    };
    use objc2_foundation::NSProcessInfo;

    use crate::api::entity::{
        MenuBarSpacingStatus, SpacingChoice, SpacingHostValues, SpacingPreset,
    };

    const KEYS: [&str; 2] = ["NSStatusItemSpacing", "NSStatusItemSelectionPadding"];
    static WRITE: Mutex<()> = Mutex::new(());
    type Pair = [Option<i64>; 2];

    fn supported() -> bool {
        let version = NSProcessInfo::processInfo().operatingSystemVersion();
        (version.majorVersion, version.minorVersion) >= (27, 3)
    }

    fn read_pair(app: &CFString, host: &CFString) -> Result<Pair, String> {
        // SAFETY: Core Foundation owns this immutable current-user selector.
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

    pub(crate) fn read() -> Result<MenuBarSpacingStatus, String> {
        if !supported() {
            return Ok(MenuBarSpacingStatus {
                supported: false,
                preset: None,
                host: None,
                has_shared_overrides: false,
            });
        }
        // SAFETY: Core Foundation owns these immutable domain/host selectors.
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
            [None, None] => SpacingPreset::System,
            [Some(8), Some(8)] => SpacingPreset::Compact,
            [Some(4), Some(4)] => SpacingPreset::Tighter,
            _ => SpacingPreset::Custom,
        };
        Ok(MenuBarSpacingStatus {
            supported: true,
            preset: Some(preset),
            host: Some(SpacingHostValues {
                spacing: host[0],
                padding: host[1],
            }),
            has_shared_overrides: shared.iter().any(Option::is_some),
        })
    }

    pub(crate) fn apply(
        preset: SpacingChoice,
        expected: SpacingHostValues,
    ) -> Result<MenuBarSpacingStatus, String> {
        if !supported() {
            return Err("Menu bar spacing requires macOS 27.3 or later".into());
        }
        let value = match preset {
            SpacingChoice::System => None,
            SpacingChoice::Compact => Some(8),
            SpacingChoice::Tighter => Some(4),
        };
        let expected_pair = [expected.spacing, expected.padding];
        let _guard = WRITE.lock().map_err(|err| err.to_string())?;
        // SAFETY: Core Foundation owns these immutable domain/host selectors.
        let (app, host) = unsafe { (kCFPreferencesAnyApplication, kCFPreferencesCurrentHost) };
        if read_pair(app, host)? != expected_pair {
            return Err("Menu bar spacing changed outside Nook".into());
        }
        write_pair(app, host, value)?;
        read()
    }

    fn write_pair(app: &CFString, host: &CFString, value: Option<i64>) -> Result<(), String> {
        // SAFETY: Core Foundation owns this immutable current-user selector.
        let user = unsafe { kCFPreferencesCurrentUser };
        let keys = KEYS.map(CFString::from_str);
        let keys = [&*keys[0], &*keys[1]];

        // SAFETY: Both preferences change together in a single domain update.
        // The dictionary holds CFString keys and CFNumber values; removals holds CFString keys.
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
}

#[cfg(target_os = "macos")]
pub(crate) use macos::{apply, read};

#[cfg(not(target_os = "macos"))]
pub(crate) fn read() -> Result<crate::api::entity::MenuBarSpacingStatus, String> {
    Ok(crate::api::entity::MenuBarSpacingStatus {
        supported: false,
        preset: None,
        host: None,
        has_shared_overrides: false,
    })
}

#[cfg(not(target_os = "macos"))]
pub(crate) fn apply(
    _: crate::api::entity::SpacingChoice,
    _: crate::api::entity::SpacingHostValues,
) -> Result<crate::api::entity::MenuBarSpacingStatus, String> {
    Err("Menu bar spacing requires macOS 27.3 or later".into())
}
