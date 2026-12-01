import { cleanup, effect, signal, Text } from "nsh";
import { t } from "nsh/i18n";
import { Mac, type SensorSnapshot, type Vector3 } from "nook-native";
import { Group, Note, PageScroll, Row } from "../ui/layout";

const axes = ["x", "y", "z"] as const;

function Reading(props: { value: string | null }) {
  return <Text class={props.value === null
    ? "text-sm text-muted-foreground"
    : "text-sm tabular-nums text-foreground"}>{props.value ?? t("sensorUnavailable")}</Text>;
}

function MotionRows(props: { title: string; detail: string; value: Vector3 | null; unit: string }) {
  return <Group title={props.title} detail={props.detail}>
    <Each of={axes}>{(axis, index) =>
      <Row label={axis().toUpperCase()} last={index() === axes.length - 1}>
        <Reading value={props.value ? `${props.value[axis()].toFixed(3)} ${props.unit}` : null} />
      </Row>
    }</Each>
  </Group>;
}

export function SensorsPage() {
  const snapshot = signal<SensorSnapshot | null>(null);
  const failed = signal(false);
  const lid = () => snapshot()?.lidDegrees ?? null;
  const lux = () => snapshot()?.ambientLux ?? null;

  effect(() => {
    let disposed = false;
    let timer: number;
    async function read() {
      try {
        const data = await Mac.sensorSnapshot();
        if (disposed) return;
        snapshot.set(data);
        failed.set(false);
      } catch {
        if (disposed) return;
        snapshot.set(null);
        failed.set(true);
      }
      timer = setTimeout(() => void read(), 400);
    }
    void read();
    cleanup(() => {
      disposed = true;
      clearTimeout(timer);
    });
  });

  return <PageScroll>
    <If when={failed()} else={<Note message={t(snapshot() ? "sensorLive" : "readLoading")} />}>
      <Note message={t("sensorReadFailed")} error />
    </If>
    <Group title={t("sensorLidAndLight")}>
      <Row label={t("sensorLidAngle")}>
        <Reading value={lid() === null ? null : `${lid()}°`} />
      </Row>
      <Row label={t("sensorAmbientLight")} last>
        <Reading value={lux() === null ? null : `${lux()?.toFixed(1)} lx`} />
      </Row>
    </Group>
    <MotionRows title={t("sensorAccelerometer")} detail={t("sensorAccelerationDetail")}
      value={snapshot()?.acceleration ?? null} unit="g" />
    <MotionRows title={t("sensorGyroscope")} detail={t("sensorGyroscopeDetail")}
      value={snapshot()?.gyroscope ?? null} unit="°/s" />
  </PageScroll>;
}
