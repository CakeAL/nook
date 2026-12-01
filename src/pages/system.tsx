import { signal, Text, View } from "nsh";
import { t } from "nsh/i18n";
import { Mac } from "nook-native";
import { Button, UsageBar } from "../ui/controls";
import { Group, Note, PageScroll, Row } from "../ui/layout";
import { layoutMotion } from "../ui/theme";
import { message } from "./preference-model";

interface Disk {
  name: string;
  file_system: string;
  disk_type: string;
  mount_point: string;
  removable: boolean;
  total_space: number;
  available_space: number;
}
interface SystemData {
  host_name: string | null;
  user_name: string | null;
  cpu_model: string;
  number_of_cpus: number;
  system_name: string | null;
  kernel_version: string | null;
  os_version: string | null;
  total_memory: number;
  total_swap: number;
  sip_status: string | null;
  time_since_boot: string | null;
  disk_infos: Disk[];
  battery_info: null | {
    current_capacity: number;
    apple_raw_current_capacity: number | null;
    design_capacity: number | null;
    apple_raw_max_capacity: number | null;
    nominal_charge_capacity: number | null;
  };
}

export function size(bytes: number) {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)} GiB`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(2)} MiB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${bytes} B`;
}

function milliampHours(value: number | null) {
  return value === null ? null : `${value} mAh`;
}

function maximumCapacityPercent(nominal: number | null, design: number | null) {
  if (nominal === null || design === null || design === 0) return null;
  return `${(nominal / design * 100).toFixed(2)}%`;
}

function DataRows(props: { values: [string, string | number | null][] }) {
  return <Each of={props.values} key={item => item[0]}>{(item, index) =>
    <Row label={t(item()[0])} last={index() === props.values.length - 1}>
      <Text class="max-w-72 text-sm text-foreground">{item()[1] ?? t("unknown")}</Text>
    </Row>
  }</Each>;
}

function DiskRow(props: { disk: Disk; last: boolean }) {
  const label = () => props.disk.name || props.disk.mount_point;
  const used = () => 100 * Math.max(0, props.disk.total_space - props.disk.available_space) / props.disk.total_space;

  return <View class={props.last ? "" : "border-b border-border"}>
    <Row label={label()} detail={`${props.disk.mount_point} · ${props.disk.file_system} · ${props.disk.disk_type}${props.disk.removable ? ` · ${t("removable")}` : ""}`} last>
      <Text class="text-sm text-foreground">{size(props.disk.available_space)} / {size(props.disk.total_space)}</Text>
    </Row>
    <View class="px-3 pb-2">
      <If when={props.disk.total_space > 0} else={<Note message={t("unknown")} />}>
        <UsageBar label={t("diskUsageLabel", { name: label() })}
          value={used()} description={t("diskUsage", { percent: used().toFixed(1) })} />
      </If>
    </View>
  </View>;
}

export function SystemPage() {
  const info = signal<SystemData | null>(null);
  const busy = signal(false);
  const error = signal("");
  async function read() {
    if (busy()) return;
    busy.set(true);
    error.set("");
    try {
      const data = await Mac.systemInfo() as SystemData;
      if (!info()) layoutMotion();
      info.set(data);
    } catch (failure) {
      error.set(message(failure));
    } finally {
      busy.set(false);
    }
  }
  void read();

  return <PageScroll>
    <View class="items-start"><Button label={t("refresh")} disabled={busy()} onPress={() => void read()} /></View>
    <If when={busy() && !info()}><Note message={t("readLoading")} /></If>
    <If when={error()}><Note message={error()} error /></If>
    <If when={info()}>
      {data => <>
        <Group title={`${data().system_name ?? "macOS"} ${data().os_version ?? ""}`}>
          <DataRows values={[
            ["host", data().host_name], ["user", data().user_name], ["cpu", data().cpu_model],
            ["cores", data().number_of_cpus], ["memory", size(data().total_memory)], ["swap", size(data().total_swap)],
            ["kernel", data().kernel_version], ["uptime", data().time_since_boot], ["sip", data().sip_status],
          ]} />
        </Group>
        <Group title={t("disks")}>
          <Each of={data().disk_infos} key={disk => disk.mount_point}>{(disk, index) =>
            <DiskRow disk={disk()} last={index() === data().disk_infos.length - 1} />
          }</Each>
        </Group>
        <If when={data().battery_info}>
          {battery => <Group title={t("battery")}>
            <DataRows values={[
              ["capacity", `${battery().current_capacity}%`],
              ["rawCapacity", milliampHours(battery().apple_raw_current_capacity)],
              ["fullChargeCapacity", milliampHours(battery().apple_raw_max_capacity)],
              ["designCapacity", milliampHours(battery().design_capacity)],
              ["maxCapacity", maximumCapacityPercent(battery().nominal_charge_capacity, battery().design_capacity)],
            ]} />
          </Group>}
        </If>
      </>}
    </If>
  </PageScroll>;
}
