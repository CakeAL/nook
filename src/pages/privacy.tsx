import { signal, Text } from "nsh";
import { t } from "nsh/i18n";
import { Mac } from "nook-native";
import { Button } from "../ui/controls";
import { Group, Note, PageScroll, Row } from "../ui/layout";
import { layoutMotion } from "../ui/theme";
import { message } from "./preference-model";

interface Indicator { system: { version: string; build: string }; overrideState: string }
const labels: Record<string, string> = { system: "default", shown: "indicatorShown", hidden: "indicatorHidden" };

export function PrivacyPage() {
  const info = signal<Indicator | null>(null);
  const error = signal("");
  async function read() {
    error.set("");
    try {
      const data = await Mac.indicatorStatus() as Indicator;
      layoutMotion();
      info.set(data);
    } catch (failure) {
      error.set(message(failure));
    }
  }
  async function openPrivacy() {
    try {
      await Mac.openPrivacySettings();
    } catch (failure) {
      error.set(message(failure));
    }
  }
  void read();
  return <PageScroll>
    <Group title={t("indicator")} detail={t("indicatorAbout")}>
      <Row label={t("osBuild")}>
        <Text class="text-sm text-foreground">{info() ? `macOS ${info()!.system.version} (${info()!.system.build})` : t("readLoading")}</Text>
      </Row>
      <Row label={t("indicatorState")} detail={t("indicatorReadOnly")} last>
        <Text class="text-sm text-foreground">{info() ? t(labels[info()!.overrideState] ?? "unknown") : t("unknown")}</Text>
      </Row>
    </Group>
    <Row label={t("privacy")} last>
      <Button label={t("privacyOpen")} onPress={() => void openPrivacy()} />
    </Row>
    <If when={error()}>
      <Note message={error()} error />
      <Row label={t("indicator")} last><Button label={t("retry")} onPress={() => void read()} /></Row>
    </If>
  </PageScroll>;
}
