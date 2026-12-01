import { announce, cleanup, effect, signal, Text, untracked, View } from "nsh";
import { t } from "nsh/i18n";
import { Mac, type BootAction, type BootOptions } from "nook-native";
import { errorMessage } from "../lib/format";
import { Button, Toggle } from "../ui/controls";
import { Group, Note, PageScroll, Row } from "../ui/layout";
import { layoutMotion } from "../ui/theme";

export function StartupPage(props: { focus: number }) {
  const state = signal<BootOptions | null>(null);
  const draft = signal<number | null | undefined>(undefined);
  const busy = signal(false);
  const reading = signal(false);
  const error = signal("");
  const status = signal("");
  let request = 0;
  let active = true;
  cleanup(() => { active = false; });

  async function load() {
    if (busy()) return;
    const revision = ++request;
    reading.set(true);
    try {
      const current = await Mac.readBootOptions();
      if (!active || request !== revision) return;
      if (!state()) layoutMotion();
      if (draft() !== undefined && (current.auto ?? null) !== (state()?.auto ?? null)) {
        draft.set(undefined);
        error.set(t("conflict"));
      } else {
        error.set("");
      }
      state.set(current);
    } catch (failure) {
      if (active && request === revision) error.set(errorMessage(failure));
    } finally {
      if (active && request === revision) reading.set(false);
    }
  }
  effect(() => { props.focus; untracked(() => void load()); });

  const value = () => draft() === undefined ? (state()?.auto ?? null) : draft();
  const lid = () => value() === 0 || value() === 1;
  const power = () => value() === 0 || value() === 2;
  function stage(nextLid: boolean, nextPower: boolean) {
    const next = nextLid && nextPower ? 0 : nextLid ? 1 : nextPower ? 2 : null;
    layoutMotion();
    draft.set(next === (state()?.auto ?? null) ? undefined : next);
  }

  async function apply(action: BootAction, next: number | null) {
    if (!state() || busy() || reading()) return;
    const expected = action === "auto" ? (state()!.auto ?? null) : (state()!.mute ?? null);
    busy.set(true);
    status.set("");
    error.set("");
    try {
      const updated = await Mac.applyBootOption(action, expected, next);
      if (!active) return;
      state.set(updated);
      status.set(t("applied"));
      announce(t("applied"));
    } catch (failure) {
      if (!active) return;
      error.set(errorMessage(failure));
      try {
        const refreshed = await Mac.readBootOptions();
        if (active) state.set(refreshed);
      } catch {
        // Keep the authorization or write error visible.
      }
    } finally {
      if (active) {
        if (action === "auto") draft.set(undefined);
        busy.set(false);
      }
    }
  }

  return <PageScroll>
    <If when={state()} else={<Note message={reading() ? t("readLoading") : error()} error={!reading()} />}>
      <Group title={t("startup")} detail={[t("bootUnavailable"), state()?.autoSupported ? t("bootAuthorize") : ""].filter(Boolean).join(" ")}>
        <Row label={t("lid")}>
          <Toggle label={t("lid")} value={lid()} disabled={!state()?.autoSupported || busy() || reading()} testID="boot-lid" onChange={next => stage(next, power())} />
        </Row>
        <Row label={t("power")} last>
          <Toggle label={t("power")} value={power()} disabled={!state()?.autoSupported || busy() || reading()} testID="boot-power" onChange={next => stage(lid(), next)} />
        </Row>
      </Group>
      <If when={draft() !== undefined}>
        <View class="flex-row justify-end gap-2">
          <Button label={t("discard")} disabled={busy()} onPress={() => draft.set(undefined)} />
          <Button label={t(busy() ? "applying" : "apply")} variant="primary" disabled={busy() || reading()} onPress={() => void apply("auto", draft() ?? null)} />
        </View>
      </If>
      <Group title={t("startupSound")} detail={t("bootAuthorize")}>
        <Row label={t("playSound")} detail={state()?.mute == null ? t("default") : undefined} last>
          <Toggle label={t("playSound")} value={state()?.mute !== 1} disabled={busy() || reading()} testID="boot-sound" onChange={next => apply("mute", next ? 0 : 1)} />
        </Row>
      </Group>
      <If when={error()}><Note message={error()} error /></If>
      <If when={status()}><Text class="text-sm text-muted-foreground">{status()}</Text></If>
    </If>
    <If when={!state() && !reading() && error()}><View class="items-start"><Button label={t("retry")} onPress={() => void load()} /></View></If>
  </PageScroll>;
}
