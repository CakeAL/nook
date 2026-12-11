import { announce, cleanup, openUrl, platform, signal } from "nsh";
import { t } from "nsh/i18n";
import { Button } from "../ui/controls";
import { Group, Note, PageScroll, Row } from "../ui/layout";
import { layoutMotion } from "../ui/theme";
import { MenuBarSpacing } from "./menu-bar-spacing";

// macOS 27.3 routes this legacy anchor to System & App Protection Override.
const appProtectionSettingsUrl = "x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension?Privacy_Accessibility";

export function PrivacyPage() {
  const [major, minor = 0] = platform.version.split(".").map(Number);
  const canOpenSettings = platform.os === "macos" && (major > 27 || (major === 27 && minor >= 3));
  const failed = signal(false);
  let active = true;
  cleanup(() => { active = false; });

  async function openSettings() {
    failed.set(false);
    const opened = await openUrl(appProtectionSettingsUrl).then(result => result.opened, () => false);
    if (active && !opened) {
      layoutMotion();
      failed.set(true);
      announce(t("indicatorSettingsFailed"));
    }
  }

  return <PageScroll>
    <Group title={t("indicator")} detail={t("indicatorAbout")}>
      <Row label={t("appProtectionOverride")} detail={t("indicatorSettingsHint")} last>
        <Button label={t("openSystemSettings")} disabled={!canOpenSettings}
          onPress={() => void openSettings()} />
      </Row>
    </Group>
    <If when={failed()}><Note message={t("indicatorSettingsFailed")} error /></If>
    <MenuBarSpacing />
  </PageScroll>;
}
