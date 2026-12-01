use super::{
    entity::{DiskInfo, SystemInfo},
    util::{checked, format_uptime, get_battery_info},
};
use std::process::Command;
use sysinfo::{CpuRefreshKind, Disks, MemoryRefreshKind, RefreshKind, System};

pub fn get_user_name() -> Option<String> {
    checked(&mut Command::new("/usr/bin/whoami"))
        .ok()
        .map(|output| String::from_utf8_lossy(&output).trim().to_owned())
}

pub fn get_system_info() -> SystemInfo {
    let sys = System::new_with_specifics(
        RefreshKind::nothing()
            .with_cpu(CpuRefreshKind::nothing())
            .with_memory(MemoryRefreshKind::everything()),
    );

    let cpu_model = sys
        .cpus()
        .first()
        .map(|cpu| cpu.brand())
        .unwrap_or("Unknown");

    let disks = Disks::new_with_refreshed_list()
        .iter()
        .map(|disk| DiskInfo {
            name: disk.name().to_string_lossy().to_string(),
            file_system: disk.file_system().to_string_lossy().to_string(),
            disk_type: disk.kind().to_string(),
            mount_point: disk.mount_point().to_string_lossy().to_string(),
            removable: disk.is_removable(),
            total_space: disk.total_space(),
            available_space: disk.available_space(),
        })
        .collect::<Vec<_>>();

    let sip_status = checked(Command::new("/usr/bin/csrutil").arg("status"))
        .ok()
        .and_then(|output| {
            String::from_utf8_lossy(&output)
                .rsplit_once(':')
                .map(|(_, status)| status.trim().to_owned())
        });

    SystemInfo {
        host_name: System::host_name(),
        user_name: get_user_name(),
        cpu_model: cpu_model.to_string(),
        number_of_cpus: sys.cpus().len() as i32,
        system_name: Some("macOS".into()),
        kernel_version: System::kernel_version(),
        os_version: System::os_version(),
        total_memory: sys.total_memory(),
        total_swap: sys.total_swap(),
        sip_status,
        time_since_boot: Some(format_uptime(System::uptime())),
        disk_infos: disks,
        battery_info: get_battery_info(),
    }
}
