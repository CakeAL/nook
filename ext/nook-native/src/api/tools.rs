use std::process::Command;

use super::util::checked;

pub(crate) fn macos_major() -> Result<u32, String> {
    let version = checked(Command::new("/usr/bin/sw_vers").arg("-productVersion"))?;
    String::from_utf8_lossy(&version)
        .trim()
        .split('.')
        .next()
        .and_then(|major| major.parse().ok())
        .ok_or_else(|| "Unknown macOS version".into())
}

#[cfg(target_os = "macos")]
pub(crate) fn choose_path(directory: bool) -> Result<Option<String>, String> {
    use objc2::MainThreadMarker;
    use objc2_app_kit::{NSModalResponseOK, NSOpenPanel};
    use objc2_foundation::NSArray;
    use objc2_uniform_type_identifiers::UTTypeApplicationBundle;

    let main = MainThreadMarker::new().ok_or("The file picker requires the macOS main thread")?;
    let panel = NSOpenPanel::openPanel(main);
    panel.setCanChooseFiles(!directory);
    panel.setCanChooseDirectories(directory);
    panel.setTreatsFilePackagesAsDirectories(false);
    if !directory {
        // The system owns this immutable constant for the application's lifetime.
        panel.setAllowedContentTypes(&NSArray::from_slice(&[unsafe { UTTypeApplicationBundle }]));
    }
    if panel.runModal() != NSModalResponseOK {
        return Ok(None);
    }
    Ok(panel
        .URL()
        .and_then(|url| url.path())
        .map(|path| path.to_string()))
}
