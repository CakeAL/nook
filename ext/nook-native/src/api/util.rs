use std::process::Command;

pub(crate) fn checked(command: &mut Command) -> Result<Vec<u8>, String> {
    let output = command.output().map_err(|error| error.to_string())?;
    if output.status.success() {
        return Ok(output.stdout);
    }
    let detail = String::from_utf8_lossy(&output.stderr);
    Err(if detail.trim().is_empty() {
        format!("{:?}: {}", command.get_program(), output.status)
    } else {
        detail.trim().to_owned()
    })
}
