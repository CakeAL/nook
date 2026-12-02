import { cleanup, signal } from "nsh";
import { t, type TranslationKey } from "nsh/i18n";
import { Mac, type IndicatorState, type IndicatorStatus } from "nook-native";
import { errorMessage } from "../lib/format";
import { CommandDetails } from "../ui/command-details";
import { Button } from "../ui/controls";
import { Group, Note, PageScroll, Row } from "../ui/layout";
import { MenuBarSpacing } from "./menu-bar-spacing";

const labels: Record<IndicatorState, TranslationKey> = {
  system: "default",
  shown: "indicatorShown",
  hidden: "indicatorHidden",
  unknown: "unknown",
};

export function PrivacyPage() {
  const info = signal<IndicatorStatus | null>(null);
  const error = signal("");
  const busy = signal(false);
  const commands = signal("");
  let active = true;
  cleanup(() => { active = false; });

  async function read() {
    error.set("");
    try {
      const status = await Mac.indicatorStatus();
      if (!active) return;
      info.set(status);
      commands.set(Mac.indicatorCommands());
    } catch (failure) {
      if (active) error.set(errorMessage(failure));
    }
  }
  async function hide() {
    if (!info()?.available || busy()) return;
    busy.set(true);
    error.set("");
    try {
      const updated = await Mac.hideIndicator();
      if (active) info.set(updated);
    } catch (failure) {
      if (active) error.set(errorMessage(failure));
    } finally {
      if (active) busy.set(false);
    }
  }
  void read();

  return <PageScroll>
    <Group title={t("indicator")} detail={t("indicatorAbout")}>
      <Row label={t(info() ? labels[info()!.overrideState] : "readLoading")}
        detail={info() ? t(info()!.available ? "indicatorRestart" : "indicatorUnavailable") : undefined} last>
        <Button label={t("hideIndicator")} disabled={!info()?.available || info()?.overrideState === "hidden" || busy()}
          onPress={() => void hide()} />
      </Row>
    </Group>
    <If when={error()}>
      <Note message={error()} error />
      <If when={!info()}><Button label={t("retry")} onPress={() => void read()} /></If>
    </If>
    <If when={commands()}><CommandDetails command={commands()} /></If>
    <MenuBarSpacing />
  </PageScroll>;
}
