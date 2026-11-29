import { appInfo, openUrl, setColorScheme, signal, Storage, Text, View } from "nsh";
import { setLocale, t } from "nsh/i18n";
import { Mac } from "nook-native";
import { Button, Choice } from "../ui/controls";
import { Group, Note, PageScroll, Row } from "../ui/layout";
import { layoutMotion } from "../ui/theme";
import { message } from "./preference-model";

type Mode = "system" | "light" | "dark";
type Language = "en" | "zh";
interface Release { tag_name: string; body: string }
const modeLabels: Record<Mode, string> = { system: "themeSystem", light: "themeLight", dark: "themeDark" };
const releasesUrl = "https://github.com/CakeAL/shell_assistant/releases";

export function createApplicationSettings() {
  const mode = signal<Mode>("system");
  const language = signal<Language>("en");
  const release = signal<Release | null>(null);
  const updateBusy = signal(false);
  const updateStatus = signal("");
  const updateError = signal("");
  const preferencesError = signal("");
  const ready = signal(false);
  const version = appInfo().version;

  async function load() {
    preferencesError.set("");
    try {
      let [savedMode, savedLanguage, imported] = await Promise.all([
        Storage.getItem("theme"), Storage.getItem("language"), Storage.getItem("importedFlutterPreferences"),
      ]);
      if (imported !== "true") {
        const [legacyMode, legacyLanguage] = await Mac.legacyPreferences() as [string | null, string | null];
        if (!savedMode && legacyMode && Object.hasOwn(modeLabels, legacyMode)) {
          savedMode = legacyMode;
          await Storage.setItem("theme", savedMode);
        }
        if (!savedLanguage && (legacyLanguage === "en" || legacyLanguage === "zh")) {
          savedLanguage = legacyLanguage;
          await Storage.setItem("language", savedLanguage);
        }
        await Storage.setItem("importedFlutterPreferences", "true");
      }
      if (savedMode && Object.hasOwn(modeLabels, savedMode)) {
        mode.set(savedMode as Mode);
        setColorScheme(mode());
      }
      if (savedLanguage === "en" || savedLanguage === "zh") {
        language.set(savedLanguage);
        setLocale(savedLanguage);
      } else {
        setLocale("en");
      }
    } catch (error) {
      preferencesError.set(message(error));
    } finally {
      ready.set(true);
    }
  }

  async function changeMode(value: Mode) {
    preferencesError.set("");
    try {
      await Storage.setItem("theme", value);
      mode.set(value);
      setColorScheme(value);
    } catch (error) {
      preferencesError.set(message(error));
    }
  }

  async function changeLanguage(value: Language) {
    preferencesError.set("");
    try {
      await Storage.setItem("language", value);
      language.set(value);
      setLocale(value);
    } catch (error) {
      preferencesError.set(message(error));
    }
  }

  async function checkUpdate() {
    if (updateBusy() || !version) return;
    updateBusy.set(true);
    updateError.set("");
    try {
      const data = await Mac.checkUpdate(version) as Release | null;
      layoutMotion();
      release.set(data);
      updateStatus.set(data ? "updateAvailable" : "upToDate");
    } catch (error) {
      updateError.set(message(error));
    } finally {
      updateBusy.set(false);
    }
  }

  async function openRelease() {
    try {
      const tag = release()?.tag_name;
      const result = await openUrl(tag ? `${releasesUrl}/tag/${encodeURIComponent(tag)}` : releasesUrl);
      if (!result.opened) updateError.set(t("openReleaseFailed"));
    } catch (error) {
      updateError.set(message(error));
    }
  }

  return {
    mode, language, ready, version, release, updateBusy, updateStatus, updateError, preferencesError,
    load, changeMode, changeLanguage, checkUpdate, openRelease,
  };
}

export type ApplicationSettings = ReturnType<typeof createApplicationSettings>;

export function ApplicationSettingsPage(props: { settings: ApplicationSettings }) {
  const settings = props.settings;
  return <PageScroll>
    <Group title={t("appearance")}>
      <Row label={t("theme")}>
        <Choice label={t("theme")} value={settings.mode()} placeholder={t("themeSystem")} disabled={!settings.ready()}
          items={Object.entries(modeLabels).map(([value, label]) => ({ value, title: t(label) }))}
          onChange={value => void settings.changeMode(value as Mode)} />
      </Row>
      <Row label={t("language")} last>
        <Choice label={t("language")} value={settings.language()} placeholder="English" disabled={!settings.ready()}
          items={[{ value: "en", title: "English" }, { value: "zh", title: "简体中文" }]}
          onChange={value => void settings.changeLanguage(value as Language)} />
      </Row>
    </Group>
    <If when={settings.preferencesError()}><Note message={settings.preferencesError()} error /></If>
    <Group title={t("about")}>
      <Row label={t("version")} detail={settings.updateStatus() ? t(settings.updateStatus(), { version: settings.release()?.tag_name }) : undefined} last>
        <Text class="text-sm text-foreground">{settings.version ?? t("unknown")}</Text>
      </Row>
    </Group>
    <If when={settings.release()?.body}>
      <Group title={t("release")}>
        <View class="p-3" selectable><Text class="text-sm text-foreground">{settings.release()!.body}</Text></View>
      </Group>
    </If>
    <View class="flex-row gap-2">
      <Button label={t(settings.updateBusy() ? "loading" : "checkUpdate")} disabled={settings.updateBusy() || !settings.version} onPress={() => void settings.checkUpdate()} />
      <Button label={t("openRelease")} onPress={() => void settings.openRelease()} />
    </View>
    <If when={settings.updateError()}><Note message={settings.updateError()} error /></If>
  </PageScroll>;
}
