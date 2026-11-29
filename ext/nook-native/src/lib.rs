use std::process::Command;

use nsh_core::prelude::*;

#[native_module("nook-native")]
fn native(registry: &mut Registry) {
    registry.module::<Mac>();
}

/// Native macOS information for Nook.
#[module]
pub struct Mac;

#[module]
impl Mac {
    /// Reads the installed version of macOS.
    pub async fn system_version() -> Result<String, String> {
        blocking(|| {
            let output = Command::new("/usr/bin/sw_vers")
                .arg("-productVersion")
                .output()
                .map_err(|error| error.to_string())?;
            if !output.status.success() {
                return Err(String::from_utf8_lossy(&output.stderr).trim().to_owned());
            }
            Ok(String::from_utf8_lossy(&output.stdout).trim().to_owned())
        })
        .await
        .map_err(|error| error.to_string())?
    }
}
