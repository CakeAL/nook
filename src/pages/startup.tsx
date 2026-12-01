import { announce, effect, signal, Text, untracked, View } from "nsh";
import { t } from "nsh/i18n";
import { Mac } from "nook-native";
import { Button, Toggle } from "../ui/controls";
import { Group, Note, PageScroll, Row } from "../ui/layout";
import { layoutMotion } from "../ui/theme";
import { message } from "./preference-model";

interface BootOptions { autoSupported: boolean; auto: number | null; mute: number | null }

export function StartupPage(props: { focus: number }) {
  const state = signal<BootOptions | null>(null);
  const draft = signal<number | null | undefined>(undefined);
  const busy = signal(false);
  const reading = signal(false);
  const error = signal("");
  const status = signal("");
  let request = 0;

  async function load() {
    if (busy()) return;
    const revision = ++request;
    reading.set(true);
    try {
      const current = await Mac.readBootOptions() as BootOptions;
      if (request !== revision) return;
      if (!state()) layoutMotion();
      if (draft() !== undefined && current.auto !== state()?.auto) {
        draft.set(undefined);
        error.set(t("conflict"));
      } else {
        error.set("");
      }
      state.set(current);
    } catch (failure) {
      if (request === revision) error.set(message(failure));
    } finally {
      if (request === revision) reading.set(false);
    }
  }
  effect(() => { props.focus; untracked(() => void load()); });

  const value = () => draft() === undefined ? state()?.auto : draft();
  const lid = () => value() === 0 || value() === 1;
  const power = () => value() === 0 || value() === 2;
  function stage(nextLid: boolean, nextPower: boolean) {
    const next = nextLid && nextPower ? 0 : nextLid ? 1 : nextPower ? 2 : null;
    layoutMotion();
    draft.set(next === state()?.auto ? undefined : next);
  }

  async function apply(action: "auto" | "mute", next: number | null) {
    if (!state() || busy() || reading()) return;
    const expected = action === "auto" ? state()!.auto : state()!.mute;
    busy.set(true);
    status.set("");
    error.set("");
    try {
      state.set(await Mac.applyBootOption(action, expected, next) as BootOptions);
      status.set(t("applied"));
      announce(t("applied"));
    } catch (failure) {
      error.set(message(failure));
      try {
        state.set(await Mac.readBootOptions() as BootOptions);
      } catch {
        // Keep the authorization or write error visible.
      }
    } finally {
      if (action === "auto") draft.set(undefined);
      busy.set(false);
    }
  }

  return <PageScroll>
    <If when={state()} else={<Note message={reading() ? t("readLoading") : error()} error={!reading()} />}>
      <Group title={t("startup")} detail={[t("bootUnavailable"), state()?.autoSupported ? t("bootAuthorize") : ""].filter(Boolean).join(" ")}>
        <Row label={t("lid")}>
          <Toggle label={t("lid")} value={lid()} disabled={!state()?.autoSupported || busy() || reading()} onChange={next => stage(next, power())} />
        </Row>
        <Row label={t("power")} last>
          <Toggle label={t("power")} value={power()} disabled={!state()?.autoSupported || busy() || reading()} onChange={next => stage(lid(), next)} />
        </Row>
      </Group>
      <If when={draft() !== undefined}>
        <View class="flex-row justify-end gap-2">
          <Button label={t("discard")} disabled={busy()} onPress={() => draft.set(undefined)} />
          <Button label={t(busy() ? "applying" : "apply")} variant="primary" disabled={busy() || reading()} onPress={() => void apply("auto", draft() ?? null)} />
        </View>
      </If>
      <Group title={t("startupSound")} detail={t("bootAuthorize")}>
        <Row label={t("playSound")} detail={state()?.mute === null ? t("default") : undefined} last>
          <Toggle label={t("playSound")} value={state()?.mute !== 1} disabled={busy() || reading()} onChange={next => apply("mute", next ? 0 : 1)} />
        </Row>
      </Group>
      <If when={error()}><Note message={error()} error /></If>
      <If when={status()}><Text class="text-sm text-muted-foreground">{status()}</Text></If>
    </If>
    <If when={!state() && !reading() && error()}><View class="items-start"><Button label={t("retry")} onPress={() => void load()} /></View></If>
  </PageScroll>;
}
