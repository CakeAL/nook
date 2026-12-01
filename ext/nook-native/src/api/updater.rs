use std::process::Command;

use semver::Version;

use super::{entity::ReleaseInfo, util::checked};

const GITHUB_RELEASE_API: &str = "https://api.github.com/repos/CakeAL/nook/releases/latest";

fn parse_release(current: &str, body: &[u8]) -> Result<Option<ReleaseInfo>, String> {
    let current = Version::parse(current).map_err(|err| err.to_string())?;
    let release: serde_json::Value =
        serde_json::from_slice(body).map_err(|err| err.to_string())?;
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

pub(crate) fn check_update(current: &str) -> Result<Option<ReleaseInfo>, String> {
    let output = checked(Command::new("/usr/bin/curl").args([
        "--fail",
        "--silent",
        "--show-error",
        "--location",
        "--max-time",
        "8",
        "--header",
        "Accept: application/vnd.github+json",
        "--user-agent",
        "Nook",
        GITHUB_RELEASE_API,
    ]))?;
    parse_release(current, &output)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_release_compares_versions_and_reports_missing_tag() {
        let newer = br#"{"tag_name":"v1.3.0","body":"Notes"}"#;
        let info = parse_release("1.2.0", newer).unwrap().unwrap();
        assert_eq!(info.tag_name, "v1.3.0");
        assert_eq!(info.body, "Notes");

        let same = br#"{"tag_name":"v1.2.0","body":"Current"}"#;
        assert!(parse_release("1.2.0", same).unwrap().is_none());

        let redirect_payload = br#"{"message":"Moved Permanently"}"#;
        assert_eq!(
            parse_release("1.2.0", redirect_payload).unwrap_err(),
            "Release tag is missing"
        );
    }
}
