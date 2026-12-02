import { announce, cleanup, effect, signal, Storage, Text, View } from "nsh";
import { t, type TranslationKey } from "nsh/i18n";
import { Mac, type CleaningIssue } from "nook-native";
import { Button, Segments } from "../ui/controls";
import { Group, Note, PageScroll, Row } from "../ui/layout";
import { layoutMotion } from "../ui/theme";

const durations = [
  { value: "30", label: "cleaning30Seconds" },
  { value: "60", label: "cleaning1Minute" },
  { value: "120", label: "cleaning2Minutes" },
  { value: "180", label: "cleaning3Minutes" },
  { value: "300", label: "cleaning5Minutes" },
] as const;
const durationKey = "cleaningTimeoutSeconds";
const issueMessages: Record<CleaningIssue, TranslationKey> = {
  unsupported: "cleaningUnsupported",
  permission: "cleaningPermission",
  accessibility: "cleaningAccessibility",
  deviceRestricted: "cleaningDeviceRestricted",
  deviceBusy: "cleaningDeviceBusy",
};

export function CleaningPage() {
  const duration = signal("60");
  const ready = signal(false);
  const busy = signal(false);
  const remaining = signal(0);
  const issue = signal<CleaningIssue | null>(null);
  const error = signal<TranslationKey | null>(null);
  const locked = () => remaining() > 0;
  const needsAccessibility = () => issue() === "accessibility";
  let disposed = false;
  let pollPending = false;
  let revision = 0;
  cleanup(() => { disposed = true; });

  function updateStatus(seconds: number) {
    if (locked() !== (seconds > 0)) {
      layoutMotion();
      announce(t(seconds > 0 ? "cleaningLocked" : "cleaningUnlocked"));
    }
    remaining.set(seconds);
  }

  async function poll() {
    if (pollPending || busy()) return;
    pollPending = true;
    const expected = revision;
    try {
      const seconds = await Mac.cleaningRemaining();
      if (!disposed && expected === revision) {
        updateStatus(seconds);
        if (error() === "cleaningStatusFailed") error.set(null);
      }
    } catch {
      if (!disposed && expected === revision) error.set("cleaningStatusFailed");
    } finally {
      pollPending = false;
    }
  }

  effect(() => {
    async function load() {
      try {
        const saved = await Storage.getItem(durationKey);
        if (!disposed && saved && durations.some(item => item.value === saved)) duration.set(saved);
      } catch {
        if (!disposed) error.set("cleaningDurationFailed");
      }
      await poll();
      if (!disposed) ready.set(true);
    }

    void load();
    const timer = setInterval(() => {
      if (locked() || error() === "cleaningStatusFailed") void poll();
    }, 500);
    cleanup(() => clearInterval(timer));
  });

  async function changeDuration(value: string) {
    if (!ready() || busy() || locked()) return;
    const previous = duration();
    duration.set(value);
    revision++;
    error.set(null);
    busy.set(true);
    try {
      await Storage.setItem(durationKey, value);
    } catch {
      if (!disposed) {
        duration.set(previous);
        error.set("cleaningDurationFailed");
      }
    } finally {
      if (!disposed) busy.set(false);
    }
  }

  async function toggleCleaning() {
    if (!ready() || busy()) return;
    const stopping = locked();
    revision++;
    error.set(null);
    issue.set(null);
    busy.set(true);
    try {
      if (stopping) {
        await Mac.stopCleaning();
        if (!disposed) updateStatus(0);
      } else {
        const result = await Mac.startCleaning(Number(duration()));
        if (!disposed) {
          issue.set(result.issue ?? null);
          updateStatus(result.remainingSeconds);
        }
      }
    } catch {
      if (!disposed) error.set(stopping ? "cleaningStopFailed" : "cleaningStartFailed");
    } finally {
      if (!disposed) busy.set(false);
    }
  }

  async function openPermissions() {
    if (busy()) return;
    error.set(null);
    busy.set(true);
    try {
      await Mac.openCleaningPermissions(needsAccessibility());
    } catch {
      if (!disposed) error.set("cleaningSettingsFailed");
    } finally {
      if (!disposed) busy.set(false);
    }
  }

  return <PageScroll>
    <Group title={t("cleaningTitle")} detail={t("cleaningDescription")}>
      <Row label={t("cleaningDuration")}>
        <Segments label={t("cleaningDuration")} value={duration()}
          items={durations.map(item => ({ value: item.value, title: t(item.label) }))}
          disabled={!ready() || busy() || locked()} testID="cleaning-duration"
          onChange={value => void changeDuration(value)} />
      </Row>
      <Row label={t("cleaningStatus")} last>
        <Text class="text-sm tabular-nums text-foreground">
          {t(!ready() ? "readLoading" : locked() ? "cleaningCountdown" : "cleaningUnlocked", { seconds: remaining() })}
        </Text>
      </Row>
    </Group>
    <View class="items-start gap-3">
      <Button label={t(locked() ? "cleaningUnlock" : "cleaningStart")} variant="primary"
        disabled={!ready() || busy()} onPress={() => void toggleCleaning()} testID="cleaning-toggle" />
      <If when={issue()}>{value => <Note message={t(issueMessages[value()])} error />}</If>
      <If when={issue() === "permission" || needsAccessibility()}>
        <Button label={t(needsAccessibility() ? "cleaningAccessibilityButton" : "cleaningPermissionButton")} disabled={busy()}
          onPress={() => void openPermissions()} testID="cleaning-permission" />
      </If>
      <If when={error()}>{value => <Note message={t(value())} error />}</If>
    </View>
  </PageScroll>;
}
