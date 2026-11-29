use std::process::Command;

use semver::Version;

use super::{entity::ReleaseInfo, util::checked};

const GITHUB_RELEASE_API: &str =
    "https://api.github.com/repos/CakeAL/shell_assistant/releases/latest";

pub(crate) fn check_update(current: &str) -> Result<Option<ReleaseInfo>, String> {
    let current = Version::parse(current).map_err(|err| err.to_string())?;
    let output = checked(Command::new("/usr/bin/curl").args([
        "--fail",
        "--silent",
        "--show-error",
        "--max-time",
        "8",
        "--user-agent",
        "Shell-Assistant",
        GITHUB_RELEASE_API,
    ]))?;
    let release: serde_json::Value =
        serde_json::from_slice(&output).map_err(|err| err.to_string())?;
    let tag_name = release["tag_name"]
        .as_str()
        .ok_or("Release tag is missing")?;
    let version =
        Version::parse(tag_name.trim_start_matches('v')).map_err(|err| err.to_string())?;
    Ok((version > current).then(|| ReleaseInfo {
        tag_name: tag_name.into(),
        body: release["body"].as_str().unwrap_or_default().into(),
    }))
}
