import { cleanup, signal, Text, View } from "nsh";
import { t, type TranslationKey } from "nsh/i18n";
import { Mac, type DiskInfo, type SystemInfo } from "nook-native";
import { errorMessage, formatBytes } from "../lib/format";
import { Button, UsageBar } from "../ui/controls";
import { Group, Note, PageScroll, Row } from "../ui/layout";
import { layoutMotion } from "../ui/theme";

function milliampHours(value: number | null | undefined) {
  return value == null ? null : `${value} mAh`;
}

function maximumCapacityPercent(nominal: number | null | undefined, design: number | null | undefined) {
  if (nominal == null || design == null || design === 0) return null;
  return `${(nominal / design * 100).toFixed(2)}%`;
}

function DataRows(props: { values: [TranslationKey, string | number | null | undefined][] }) {
  return <Each of={props.values} key={item => item[0]}>{(item, index) =>
    <Row label={t(item()[0])} last={index() === props.values.length - 1}>
      <Text class="max-w-72 text-sm text-foreground">{item()[1] ?? t("unknown")}</Text>
    </Row>
  }</Each>;
}

function DiskRow(props: { disk: DiskInfo; last: boolean }) {
  const label = () => props.disk.name || props.disk.mountPoint;
  const used = () => 100 * Math.max(0, props.disk.totalSpace - props.disk.availableSpace) / props.disk.totalSpace;

  return <View class={props.last ? "" : "border-b border-border"}>
    <Row label={label()} detail={`${props.disk.mountPoint} · ${props.disk.fileSystem} · ${props.disk.diskType}${props.disk.removable ? ` · ${t("removable")}` : ""}`} last>
      <Text class="text-sm text-foreground">{formatBytes(props.disk.availableSpace)} / {formatBytes(props.disk.totalSpace)}</Text>
    </Row>
    <View class="px-3 pb-2">
      <If when={props.disk.totalSpace > 0} else={<Note message={t("unknown")} />}>
        <UsageBar label={t("diskUsageLabel", { name: label() })}
          value={used()} description={t("diskUsage", { percent: used().toFixed(1) })} />
      </If>
    </View>
  </View>;
}

export function SystemPage() {
  const info = signal<SystemInfo | null>(null);
  const busy = signal(false);
  const error = signal("");
  let active = true;
  cleanup(() => { active = false; });

  async function read() {
    if (busy()) return;
    busy.set(true);
    error.set("");
    try {
      const data = await Mac.systemInfo();
      if (!active) return;
      if (!info()) layoutMotion();
      info.set(data);
    } catch (failure) {
      if (active) error.set(errorMessage(failure));
    } finally {
      if (active) busy.set(false);
    }
  }
  void read();

  return <PageScroll>
    <View class="items-start"><Button label={t("refresh")} disabled={busy()} onPress={() => void read()} /></View>
    <If when={busy() && !info()}><Note message={t("readLoading")} /></If>
    <If when={error()}><Note message={error()} error /></If>
    <If when={info()}>
      {data => <>
        <Group title={`${data().systemName ?? "macOS"} ${data().osVersion ?? ""}`}>
          <DataRows values={[
            ["host", data().hostName], ["user", data().userName], ["cpu", data().cpuModel],
            ["cores", data().numberOfCpus], ["memory", formatBytes(data().totalMemory)], ["swap", formatBytes(data().totalSwap)],
            ["kernel", data().kernelVersion], ["uptime", data().timeSinceBoot], ["sip", data().sipStatus],
          ]} />
        </Group>
        <Group title={t("disks")}>
          <Each of={data().diskInfos} key={disk => disk.mountPoint}>{(disk, index) =>
            <DiskRow disk={disk()} last={index() === data().diskInfos.length - 1} />
          }</Each>
        </Group>
        <If when={data().batteryInfo}>
          {battery => <Group title={t("battery")}>
            <DataRows values={[
              ["capacity", `${battery().currentCapacity}%`],
              ["rawCapacity", milliampHours(battery().appleRawCurrentCapacity)],
              ["fullChargeCapacity", milliampHours(battery().appleRawMaxCapacity)],
              ["designCapacity", milliampHours(battery().designCapacity)],
              ["maxCapacity", maximumCapacityPercent(battery().nominalChargeCapacity, battery().designCapacity)],
            ]} />
          </Group>}
        </If>
      </>}
    </If>
  </PageScroll>;
}
