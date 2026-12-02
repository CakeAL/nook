import { appInfo, openUrl, setColorScheme, signal, Storage, Text, View } from "nsh";
import { setLocale, t, type TranslationKey } from "nsh/i18n";
import { Mac, type ReleaseInfo } from "nook-native";
import { errorMessage } from "../lib/format";
import { Button, Choice } from "../ui/controls";
import { Group, Note, PageScroll, Row } from "../ui/layout";
import { layoutMotion } from "../ui/theme";

type Mode = "system" | "light" | "dark";
type Language = "en" | "zh";
const modeLabels: Record<Mode, TranslationKey> = { system: "themeSystem", light: "themeLight", dark: "themeDark" };
const releasesUrl = "https://github.com/CakeAL/nook/releases";

export function createApplicationSettings() {
  const mode = signal<Mode>("system");
  const language = signal<Language>("en");
  const release = signal<ReleaseInfo | null>(null);
  const updateBusy = signal(false);
  const updateStatus = signal<"updateAvailable" | "upToDate" | null>(null);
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
        const legacy = await Mac.legacyPreferences();
        if (!savedMode && legacy.mode && Object.hasOwn(modeLabels, legacy.mode)) {
          savedMode = legacy.mode;
          await Storage.setItem("theme", savedMode);
        }
        if (!savedLanguage && (legacy.locale === "en" || legacy.locale === "zh")) {
          savedLanguage = legacy.locale;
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
      preferencesError.set(errorMessage(error));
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
      preferencesError.set(errorMessage(error));
    }
  }

  async function changeLanguage(value: Language) {
    preferencesError.set("");
    try {
      await Storage.setItem("language", value);
      language.set(value);
      setLocale(value);
    } catch (error) {
      preferencesError.set(errorMessage(error));
    }
  }

  async function checkUpdate() {
    if (updateBusy() || !version) return;
    updateBusy.set(true);
    updateError.set("");
    try {
      const data = await Mac.checkUpdate(version);
      layoutMotion();
      release.set(data);
      updateStatus.set(data ? "updateAvailable" : "upToDate");
    } catch (error) {
      updateError.set(errorMessage(error));
    } finally {
      updateBusy.set(false);
    }
  }

  async function openRelease() {
    try {
      const tag = release()?.tagName;
      const result = await openUrl(tag ? `${releasesUrl}/tag/${encodeURIComponent(tag)}` : releasesUrl);
      if (!result.opened) updateError.set(t("openReleaseFailed"));
    } catch (error) {
      updateError.set(errorMessage(error));
    }
  }

  return {
    mode, language, ready, version, release, updateBusy, updateStatus, updateError, preferencesError,
    load, changeMode, changeLanguage, checkUpdate, openRelease,
  };
}

export type ApplicationSettings = ReturnType<typeof createApplicationSettings>;

export function ApplicationSettingsPage(props: { settings: ApplicationSettings }) {
  const updateDetail = () => {
    const release = props.settings.release();
    if (release) return t("updateAvailable", { version: release.tagName });
    return props.settings.updateStatus() === "upToDate" ? t("upToDate") : undefined;
  };
  return <PageScroll>
    <Group title={t("appearance")}>
      <Row label={t("theme")}>
        <Choice label={t("theme")} value={props.settings.mode()} placeholder={t("themeSystem")} disabled={!props.settings.ready()}
          items={Object.entries(modeLabels).map(([value, label]) => ({ value, title: t(label) }))}
          onChange={value => void props.settings.changeMode(value as Mode)} />
      </Row>
      <Row label={t("language")} last>
        <Choice label={t("language")} value={props.settings.language()} placeholder="English" disabled={!props.settings.ready()}
          items={[{ value: "en", title: "English" }, { value: "zh", title: "简体中文" }]}
          onChange={value => void props.settings.changeLanguage(value as Language)} />
      </Row>
    </Group>
    <If when={props.settings.preferencesError()}><Note message={props.settings.preferencesError()} error /></If>
    <Group title={t("about")}>
      <Row label={t("version")} detail={updateDetail()} last>
        <Text class="text-sm text-foreground">{props.settings.version ?? t("unknown")}</Text>
      </Row>
    </Group>
    <If when={props.settings.release()?.body}>
      <Group title={t("release")}>
        <View class="p-3" selectable><Text class="text-sm text-foreground">{props.settings.release()!.body}</Text></View>
      </Group>
    </If>
    <View class="flex-row gap-2">
      <Button label={t(props.settings.updateBusy() ? "loading" : "checkUpdate")} disabled={props.settings.updateBusy() || !props.settings.version} onPress={() => void props.settings.checkUpdate()} />
      <Button label={t("openRelease")} onPress={() => void props.settings.openRelease()} />
    </View>
    <If when={props.settings.updateError()}><Note message={props.settings.updateError()} error /></If>
  </PageScroll>;
}
