use std::sync::Mutex;

use objc2_core_foundation::{
    CFBoolean, CFPreferencesCopyValue, CFPreferencesSetValue, CFPreferencesSynchronize,
    CFPropertyList, CFString, kCFPreferencesAnyApplication, kCFPreferencesAnyHost,
    kCFPreferencesCurrentUser,
};

use super::{
    entity::{ScrollEdgeApp, ScrollEdgePreference, ScrollEdgePreferences, ScrollEdgeValue},
    tools::{app_preference_identity, macos_major, validate_bundle_id},
};

const BACKGROUND: &str = "MPV8";
const EFFECT: &str = "NSScrollPocketEnabled";
static WRITES: Mutex<()> = Mutex::new(());

fn global_domain() -> &'static CFString {
    // SAFETY: Core Foundation owns the immutable global domain selector.
    unsafe { kCFPreferencesAnyApplication }
}

fn user_and_host() -> (&'static CFString, &'static CFString) {
    // SAFETY: Core Foundation owns these immutable selectors. AnyHost is the scope of defaults without -currentHost.
    unsafe { (kCFPreferencesCurrentUser, kCFPreferencesAnyHost) }
}

fn read_value(domain: &CFString, key: &CFString) -> Result<ScrollEdgeValue, String> {
    let (user, host) = user_and_host();
    if !CFPreferencesSynchronize(domain, user, host) {
        return Err("Could not read the scroll edge preferences".into());
    }
    Ok(match CFPreferencesCopyValue(key, domain, user, host) {
        None => ScrollEdgeValue::Default,
        Some(raw) => match raw.downcast_ref::<CFBoolean>().map(CFBoolean::value) {
            Some(true) => ScrollEdgeValue::Enabled,
            Some(false) => ScrollEdgeValue::Disabled,
            None => ScrollEdgeValue::Invalid,
        },
    })
}

pub(crate) fn read() -> Result<Option<ScrollEdgePreferences>, String> {
    if macos_major()? < 27 {
        return Ok(None);
    }
    let domain = global_domain();
    Ok(Some(ScrollEdgePreferences {
        background: read_value(domain, &CFString::from_str(BACKGROUND))?,
        effect: read_value(domain, &CFString::from_str(EFFECT))?,
    }))
}

pub(crate) fn read_app(path: &str) -> Result<ScrollEdgeApp, String> {
    require_supported()?;
    let (name, bundle_id) = app_preference_identity(path)?;
    let effect = read_value(&CFString::from_str(&bundle_id), &CFString::from_str(EFFECT))?;
    Ok(ScrollEdgeApp {
        name,
        bundle_id,
        effect,
    })
}

fn require_supported() -> Result<(), String> {
    if macos_major()? < 27 {
        return Err("Scroll edge preferences require macOS 27 or later".into());
    }
    Ok(())
}

pub(crate) fn apply(
    preference: ScrollEdgePreference,
    bundle_id: Option<&str>,
    expected: ScrollEdgeValue,
    value: ScrollEdgeValue,
) -> Result<ScrollEdgeValue, String> {
    require_supported()?;
    let key = match (preference, bundle_id) {
        (ScrollEdgePreference::Background, None) => BACKGROUND,
        (ScrollEdgePreference::Effect, _) => EFFECT,
        (ScrollEdgePreference::Background, Some(_)) => {
            return Err("The scroll edge background preference requires the global domain".into());
        }
    };
    let key = CFString::from_str(key);
    if let Some(bundle_id) = bundle_id {
        let domain = CFString::from_str(validate_bundle_id(bundle_id)?);
        apply_value(&domain, &key, expected, value)
    } else {
        apply_value(global_domain(), &key, expected, value)
    }
}

fn apply_value(
    domain: &CFString,
    key: &CFString,
    expected: ScrollEdgeValue,
    value: ScrollEdgeValue,
) -> Result<ScrollEdgeValue, String> {
    let raw: Option<&CFPropertyList> = match value {
        ScrollEdgeValue::Default => None,
        ScrollEdgeValue::Enabled => Some(CFBoolean::new(true)),
        ScrollEdgeValue::Disabled => Some(CFBoolean::new(false)),
        ScrollEdgeValue::Invalid => return Err("Choose a valid scroll edge preference".into()),
    };
    let _guard = WRITES.lock().map_err(|err| err.to_string())?;
    let current = read_value(domain, key)?;
    if current == value {
        return Ok(current);
    }
    if current != expected {
        return Err("The scroll edge preference changed outside Nook".into());
    }
    let (user, host) = user_and_host();
    // SAFETY: raw is a Core Foundation Boolean or None to delete this key.
    unsafe { CFPreferencesSetValue(key, raw, domain, user, host) };
    let confirmed = read_value(domain, key)?;
    if confirmed != value {
        return Err("Could not confirm the saved scroll edge preference".into());
    }
    Ok(confirmed)
}

#[cfg(test)]
mod tests {
    use super::*;
    use ScrollEdgeValue::{Default, Disabled, Enabled};

    #[test]
    fn writes_and_removes_only_the_selected_key() -> Result<(), String> {
        let temporary = tempfile::tempdir().map_err(|err| err.to_string())?;
        let suffix = temporary.path().file_name().unwrap().to_string_lossy();
        let domain = CFString::from_str(&format!("com.cakeal.nook.scroll-edge{suffix}"));
        let background = CFString::from_str(BACKGROUND);
        let effect = CFString::from_str(EFFECT);
        assert_eq!(read_value(&domain, &effect)?, Default);
        let result = (|| {
            let soft = apply_value(&domain, &background, Default, Disabled)?;
            let enabled = apply_value(&domain, &effect, Default, Enabled)?;
            let conflict = apply_value(&domain, &effect, Default, Disabled).is_err();
            let disabled = apply_value(&domain, &effect, Enabled, Disabled)?;
            let cleared = apply_value(&domain, &effect, Disabled, Default)?;
            Ok::<_, String>((
                soft,
                enabled,
                conflict,
                disabled,
                cleared,
                read_value(&domain, &background)?,
            ))
        })();
        for key in [&background, &effect] {
            let current = read_value(&domain, key)?;
            apply_value(&domain, key, current, Default)?;
        }
        assert_eq!(
            result?,
            (Disabled, Enabled, true, Disabled, Default, Disabled)
        );
        Ok(())
    }
}
