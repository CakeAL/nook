use super::entity::BatteryInfo;
use anyhow::{Result, anyhow};
use plist::Value;
use std::{
    process::Command,
    time::{SystemTime, UNIX_EPOCH},
};

pub(crate) fn get_battery_info() -> Option<BatteryInfo> {
    let result = Command::new("/usr/sbin/ioreg")
        .args(["-arn", "AppleSmartBattery"])
        .output()
        .ok()?;
    let root = Value::from_reader(std::io::Cursor::new(result.stdout)).ok()?;
    let battery = root.as_array()?.first()?.as_dictionary()?;
    let number = |key| battery.get(key).and_then(Value::as_signed_integer);
    Some(BatteryInfo {
        current_capacity: number("CurrentCapacity")?.try_into().ok()?,
        apple_raw_current_capacity: number("AppleRawCurrentCapacity").unwrap_or_default() as i32,
        design_capacity: number("DesignCapacity").unwrap_or_default() as i32,
        apple_raw_max_capacity: number("AppleRawMaxCapacity").unwrap_or_default() as i32,
    })
}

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

pub(crate) fn calculate_time_since_boot() -> Result<String> {
    let output = Command::new("/usr/sbin/sysctl")
        .arg("kern.boottime")
        .output()?;
    let result = String::from_utf8_lossy(&output.stdout).to_string();
    // 截取 boot 时间戳
    let sec = result
        .split("sec = ")
        .nth(1)
        .and_then(|s| s.split(',').next())
        .ok_or(anyhow!("Failed to parse kern.boottime"))?
        .trim()
        .parse::<u64>()?;
    // 获取当前 UNIX 时间戳
    let now = SystemTime::now().duration_since(UNIX_EPOCH)?.as_secs();

    // 计算 uptime（当前时间 - boottime）
    let uptime_seconds = now.saturating_sub(sec);

    // 转换为 天, 小时, 分钟, 秒
    let days = uptime_seconds / 86400;
    let hours = (uptime_seconds % 86400) / 3600;
    let minutes = (uptime_seconds % 3600) / 60;
    let seconds = uptime_seconds % 60;

    // 格式化输出
    Ok(format!(
        "{} d, {} hr, {} min, {} sec",
        days, hours, minutes, seconds
    ))
}
