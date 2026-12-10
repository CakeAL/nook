use std::sync::Mutex;

use objc2_core_foundation::{
    CFArray, CFBoolean, CFDictionary, CFPreferencesCopyValue, CFPreferencesSetMultiple,
    CFPreferencesSynchronize, CFString, kCFPreferencesAnyApplication, kCFPreferencesAnyHost,
    kCFPreferencesCurrentUser,
};

use super::{
    entity::{ScrollEdgeApp, ScrollEdgePreferences, ScrollEdgeStyle, ScrollEdgeValue},
    tools::{app_preference_identity, macos_major, validate_bundle_id},
};

const BACKGROUND: &str = "MPV8";
const EFFECT: &str = "NSScrollPocketEnabled";
const INHERITED: ScrollEdgePreferences = ScrollEdgePreferences {
    background: ScrollEdgeValue::Default,
    effect: ScrollEdgeValue::Default,
};
static WRITES: Mutex<()> = Mutex::new(());

fn global_domain() -> &'static CFString {
    // SAFETY: Core Foundation owns the immutable global domain selector.
    unsafe { kCFPreferencesAnyApplication }
}

fn user_and_host() -> (&'static CFString, &'static CFString) {
    // SAFETY: Core Foundation owns these immutable selectors. AnyHost is the scope of defaults without -currentHost.
    unsafe { (kCFPreferencesCurrentUser, kCFPreferencesAnyHost) }
}

fn read_domain(domain: &CFString) -> Result<ScrollEdgePreferences, String> {
    let (user, host) = user_and_host();
    if !CFPreferencesSynchronize(domain, user, host) {
        return Err("Could not read the scroll edge preferences".into());
    }
    let read_key = |key| match CFPreferencesCopyValue(&CFString::from_str(key), domain, user, host)
    {
        None => ScrollEdgeValue::Default,
        Some(raw) => match raw.downcast_ref::<CFBoolean>().map(CFBoolean::value) {
            Some(true) => ScrollEdgeValue::Enabled,
            Some(false) => ScrollEdgeValue::Disabled,
            None => ScrollEdgeValue::Invalid,
        },
    };
    Ok(ScrollEdgePreferences {
        background: read_key(BACKGROUND),
        effect: read_key(EFFECT),
    })
}

pub(crate) fn read() -> Result<Option<ScrollEdgePreferences>, String> {
    if macos_major()? < 27 {
        return Ok(None);
    }
    read_domain(global_domain()).map(Some)
}

pub(crate) fn read_app(path: &str) -> Result<ScrollEdgeApp, String> {
    require_supported()?;
    let (name, bundle_id) = app_preference_identity(path)?;
    let preferences = read_domain(&CFString::from_str(&bundle_id))?;
    Ok(ScrollEdgeApp {
        name,
        bundle_id,
        preferences,
    })
}

pub(crate) fn commands(
    bundle_id: Option<&str>,
    preferences: ScrollEdgePreferences,
) -> Result<String, String> {
    let domain = bundle_id
        .map(validate_bundle_id)
        .transpose()?
        .unwrap_or("-g");
    use ScrollEdgeValue::{Default, Disabled, Enabled, Invalid};

    Ok([
        (BACKGROUND, preferences.background),
        (EFFECT, preferences.effect),
    ]
    .into_iter()
    .filter_map(|(key, value)| match value {
        Default => Some(format!("/usr/bin/defaults delete {domain} {key}")),
        Enabled | Disabled => Some(format!(
            "/usr/bin/defaults write {domain} {key} -bool {}",
            value == Enabled
        )),
        Invalid => None,
    })
    .collect::<Vec<_>>()
    .join("\n"))
}

fn require_supported() -> Result<(), String> {
    if macos_major()? < 27 {
        return Err("Scroll edge preferences require macOS 27 or later".into());
    }
    Ok(())
}

pub(crate) fn apply(
    bundle_id: Option<&str>,
    expected: ScrollEdgePreferences,
    style: Option<ScrollEdgeStyle>,
) -> Result<ScrollEdgePreferences, String> {
    require_supported()?;
    let app_domain = bundle_id
        .map(validate_bundle_id)
        .transpose()?
        .map(CFString::from_str);
    let domain = match &app_domain {
        Some(app) => app,
        None => global_domain(),
    };
    apply_style(domain, expected, style)
}

fn apply_style(
    domain: &CFString,
    expected: ScrollEdgePreferences,
    style: Option<ScrollEdgeStyle>,
) -> Result<ScrollEdgePreferences, String> {
    use ScrollEdgeValue::{Disabled, Enabled};

    let value = match style {
        Some(ScrollEdgeStyle::Transparent) => ScrollEdgePreferences {
            background: Enabled,
            effect: Disabled,
        },
        Some(ScrollEdgeStyle::Softer) => ScrollEdgePreferences {
            background: Disabled,
            effect: Enabled,
        },
        Some(ScrollEdgeStyle::Standard) => ScrollEdgePreferences {
            background: Enabled,
            effect: Enabled,
        },
        None => INHERITED,
    };
    let _guard = WRITES.lock().map_err(|err| err.to_string())?;
    let current = read_domain(domain)?;
    if current == value {
        return Ok(current);
    }
    if current != expected {
        return Err("The scroll edge preferences changed outside Nook".into());
    }

    let (user, host) = user_and_host();
    let background = CFString::from_str(BACKGROUND);
    let effect = CFString::from_str(EFFECT);
    let keys = [&*background, &*effect];
    if style.is_some() {
        let values = [
            CFBoolean::new(value.background == Enabled),
            CFBoolean::new(value.effect == Enabled),
        ];
        let changes = CFDictionary::from_slices(&keys, &values);
        // SAFETY: The dictionary contains CFString keys and CFBoolean values.
        unsafe { CFPreferencesSetMultiple(Some(changes.as_opaque()), None, domain, user, host) };
    } else {
        let removals = CFArray::from_objects(&keys);
        // SAFETY: The array contains the two CFString keys to remove.
        unsafe { CFPreferencesSetMultiple(None, Some(removals.as_opaque()), domain, user, host) };
    }

    let confirmed = read_domain(domain)?;
    if confirmed != value {
        return Err("Could not confirm the saved scroll edge preferences".into());
    }
    Ok(confirmed)
}

#[cfg(test)]
mod tests {
    use super::*;
    use ScrollEdgeStyle::{Softer, Standard, Transparent};
    use ScrollEdgeValue::{Disabled, Enabled};

    #[test]
    fn writes_and_clears_styles_in_an_isolated_app_domain() -> Result<(), String> {
        let temporary = tempfile::tempdir().map_err(|err| err.to_string())?;
        let suffix = temporary.path().file_name().unwrap().to_string_lossy();
        let domain = CFString::from_str(&format!("com.cakeal.nook.scroll-edge{suffix}"));
        assert_eq!(read_domain(&domain)?, INHERITED);
        let result = (|| {
            let soft = apply_style(&domain, INHERITED, Some(Softer))?;
            let conflict = apply_style(&domain, INHERITED, Some(Standard)).is_err();
            let standard = apply_style(&domain, soft, Some(Standard))?;
            let transparent = apply_style(&domain, standard, Some(Transparent))?;
            Ok::<_, String>((soft, conflict, standard, transparent))
        })();

        assert_eq!(
            apply_style(&domain, read_domain(&domain)?, None)?,
            INHERITED
        );
        let (soft, conflict, standard, transparent) = result?;
        assert_eq!((soft.background, soft.effect), (Disabled, Enabled));
        assert!(conflict);
        assert_eq!((standard.background, standard.effect), (Enabled, Enabled));
        assert_eq!(
            (transparent.background, transparent.effect),
            (Enabled, Disabled)
        );
        Ok(())
    }
}
