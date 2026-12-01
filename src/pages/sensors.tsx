import { cleanup, effect, signal, Text } from "nsh";
import { t } from "nsh/i18n";
import { Mac } from "nook-native";
import { Group, Note, PageScroll, Row } from "../ui/layout";

type Vector = [number, number, number];
interface SensorSnapshot {
  lid_degrees: number | null;
  acceleration: Vector | null;
  gyroscope: Vector | null;
  ambient_lux: number | null;
}

function Reading(props: { value: string | null }) {
  return <Text class={props.value === null
    ? "text-sm text-muted-foreground"
    : "text-sm tabular-nums text-foreground"}>{props.value ?? t("sensorUnavailable")}</Text>;
}

function MotionRows(props: { title: string; detail: string; value: Vector | null; unit: string }) {
  return <Group title={props.title} detail={props.detail}>
    <Each of={["X", "Y", "Z"]}>{(axis, index) =>
      <Row label={axis()} last={index() === 2}>
        <Reading value={props.value ? `${props.value[index()].toFixed(3)} ${props.unit}` : null} />
      </Row>
    }</Each>
  </Group>;
}

export function SensorsPage() {
  const snapshot = signal<SensorSnapshot | null>(null);
  const failed = signal(false);
  const lid = () => snapshot()?.lid_degrees ?? null;
  const lux = () => snapshot()?.ambient_lux ?? null;

  effect(() => {
    let disposed = false;
    let timer: number;
    async function read() {
      try {
        const data = await Mac.sensorSnapshot() as SensorSnapshot;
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
