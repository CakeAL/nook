import { signal } from "nsh";
import { t } from "nsh/i18n";
import { Mac } from "nook-native";
import { CommandDetails } from "../ui/command-details";
import { Button } from "../ui/controls";
import { Group, Note, PageScroll, Row } from "../ui/layout";
import { MenuBarSpacing } from "./menu-bar-spacing";
import { message } from "./preference-model";

interface Indicator { available: boolean; overrideState: string }
const labels: Record<string, string> = { system: "default", shown: "indicatorShown", hidden: "indicatorHidden" };

export function PrivacyPage() {
  const info = signal<Indicator | null>(null);
  const error = signal("");
  const busy = signal(false);
  const commands = signal("");
  async function read() {
    error.set("");
    try {
      info.set(await Mac.indicatorStatus() as Indicator);
      commands.set(await Mac.indicatorCommands() as string);
    } catch (failure) {
      error.set(message(failure));
    }
  }
  async function hide() {
    if (!info()?.available || busy()) return;
    busy.set(true);
    error.set("");
    try {
      info.set(await Mac.hideIndicator() as Indicator);
    } catch (failure) {
      error.set(message(failure));
    } finally {
      busy.set(false);
    }
  }
  void read();

  return <PageScroll>
    <Group title={t("indicator")} detail={t("indicatorAbout")}>
      <Row label={t(labels[info()?.overrideState ?? ""] ?? (info() ? "unknown" : "readLoading"))}
        detail={info() ? t(info()?.available ? "indicatorRestart" : "indicatorUnavailable") : undefined} last>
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
