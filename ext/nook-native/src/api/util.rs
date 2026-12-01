use super::entity::BatteryInfo;
use anyhow::{Result, anyhow};
use plist::{Dictionary, Value};
use std::{
    process::Command,
    time::{SystemTime, UNIX_EPOCH},
};

pub(crate) fn get_battery_info() -> Option<BatteryInfo> {
    let result = Command::new("/usr/sbin/ioreg")
        .args(["-arn", "AppleSmartBattery"])
        .output()
        .ok()?;
    if !result.status.success() {
        return None;
    }
    let root = Value::from_reader(std::io::Cursor::new(result.stdout)).ok()?;
    root.as_array()?
        .iter()
        .filter_map(Value::as_dictionary)
        .find_map(parse_battery)
}

fn parse_battery(battery: &Dictionary) -> Option<BatteryInfo> {
    if battery.get("BatteryInstalled").and_then(Value::as_boolean) == Some(false) {
        return None;
    }
    let data = battery.get("BatteryData").and_then(Value::as_dictionary);
    let number = |key| {
        battery
            .get(key)
            .and_then(Value::as_unsigned_integer)
            .or_else(|| data?.get(key)?.as_unsigned_integer())
    };
    let current = number("CurrentCapacity")?;
    let maximum = number("MaxCapacity")
        .filter(|value| *value > 0)
        .unwrap_or(100);
    let charge = (100.0 * current as f64 / maximum as f64)
        .round()
        .clamp(0.0, 100.0);
    let capacity = |key| number(key).and_then(|value| u32::try_from(value).ok());
    Some(BatteryInfo {
        current_capacity: charge as u8,
        apple_raw_current_capacity: capacity("AppleRawCurrentCapacity"),
        design_capacity: capacity("DesignCapacity"),
        apple_raw_max_capacity: capacity("AppleRawMaxCapacity"),
        nominal_charge_capacity: capacity("NominalChargeCapacity"),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn battery_reads_nested_capacities_and_preserves_missing_values() {
        let mut battery = Dictionary::new();
        battery.insert("CurrentCapacity".into(), Value::Integer(100.into()));
        battery.insert("MaxCapacity".into(), Value::Integer(100.into()));
        let mut nested = Dictionary::new();
        nested.insert(
            "AppleRawCurrentCapacity".into(),
            Value::Integer(7186.into()),
        );
        nested.insert("AppleRawMaxCapacity".into(), Value::Integer(7199.into()));
        nested.insert("NominalChargeCapacity".into(), Value::Integer(7443.into()));
        battery.insert("BatteryData".into(), Value::Dictionary(nested));

        let info = parse_battery(&battery).unwrap();
        assert_eq!(info.current_capacity, 100);
        assert_eq!(info.apple_raw_current_capacity, Some(7186));
        assert_eq!(info.apple_raw_max_capacity, Some(7199));
        assert_eq!(info.nominal_charge_capacity, Some(7443));
        assert_eq!(info.design_capacity, None);
    }

    #[test]
    fn battery_normalizes_capacity_on_macs_that_report_milliamp_hours() {
        let mut battery = Dictionary::new();
        battery.insert("CurrentCapacity".into(), Value::Integer(2400.into()));
        battery.insert("MaxCapacity".into(), Value::Integer(4800.into()));
        assert_eq!(parse_battery(&battery).unwrap().current_capacity, 50);
    }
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
