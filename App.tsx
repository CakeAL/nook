import { effect, Image, mount, platform, Scroll, signal, Text, untracked, View } from "nsh";
import { Application, Window, titleBar } from "nsh/desktop";
import { t } from "nsh/i18n";
import icon from "./assets/icon.png";
import { AppInspector, createAppInspector } from "./src/pages/app-inspector";
import { AppearancePage } from "./src/pages/appearance";
import { ApplicationSettingsPage, createApplicationSettings } from "./src/pages/application-settings";
import { CleaningPage } from "./src/pages/cleaning";
import { FoldersPage } from "./src/pages/folders";
import { createPreferences } from "./src/pages/preference-model";
import { PreferencesPage } from "./src/pages/preferences";
import { PrivacyPage } from "./src/pages/privacy";
import { SensorsPage } from "./src/pages/sensors";
import { StartupPage } from "./src/pages/startup";
import { SystemPage } from "./src/pages/system";
import type { SettingGroup } from "nook-native";
import { NavigationButton } from "./src/ui/controls";
import { SystemAccentTheme, WindowToolbar, layoutMotion } from "./src/ui/theme";

const preferencePages = ["screenshot", "dock", "finder", "desktop", "keyboard"] as const;
const systemPages = [...preferencePages, "appearance", "boot", "privacy"] as const;
const toolPages = ["apps", "folders", "sensors", "cleaning"] as const;
const utilityPages = ["system", "settings"] as const;
type PageID = (typeof systemPages | typeof toolPages | typeof utilityPages)[number];

function isPreference(page: PageID): page is SettingGroup {
  return preferencePages.some(id => id === page);
}

function App(props: { focus: number }) {
  const current = signal<PageID>("apps");
  const toolbarCenter = signal(28);
  const toolbarHeight = () => Math.max(toolbarCenter() * 2, titleBar().height);
  const preferences = {
    screenshot: createPreferences("screenshot"),
    dock: createPreferences("dock"),
    finder: createPreferences("finder"),
    desktop: createPreferences("desktop"),
    keyboard: createPreferences("keyboard"),
  };
  const inspector = createAppInspector();
  const settings = createApplicationSettings();
  void settings.load();
  void settings.checkUpdate();

  function navigate(page: PageID) {
    if (current() === page) return;
    layoutMotion();
    current.set(page);
  }

  effect(() => {
    const page = current();
    props.focus;
    if (isPreference(page)) untracked(() => void preferences[page].load());
  });

  function Nav(props: { id: PageID }) {
    return <NavigationButton icon={props.id} label={t(props.id)} selected={current() === props.id}
      changed={isPreference(props.id) && Object.keys(preferences[props.id].drafts()).length > 0}
      onPress={() => navigate(props.id)} />;
  }

  return <View class="flex-1 flex-row">
    <SystemAccentTheme focus={props.focus} />
    <WindowToolbar onMeasure={center => toolbarCenter.set(center)} />
    <View class={`w-[200px] shrink-0 border-r border-border ${platform.os === "macos" ? "bg-sidebar/20" : "bg-sidebar"}`}>
      <View desktop={{ windowDrag: true }} style={{ height: toolbarCenter() * 2 }} />
      <View class="px-3.5 pt-1 pb-3 flex-row items-center gap-2">
        <Image src={icon} class="size-6" />
        <Text class="text-base font-semibold text-foreground">{t("brand")}</Text>
      </View>
      <Scroll class="flex-1 min-h-0" contentClass="px-2.5 pb-3 gap-4">
        <View class="gap-0.5">
          <Text class="px-2.5 pb-1 text-xs font-semibold text-muted-foreground">{t("tools")}</Text>
          <Each of={platform.os === "macos" ? toolPages : toolPages.filter(id => id !== "sensors" && id !== "cleaning")}>{id => <Nav id={id()} />}</Each>
        </View>
        <View class="gap-0.5">
          <Text class="px-2.5 pb-1 text-xs font-semibold text-muted-foreground">{t("preferences")}</Text>
          <Each of={systemPages}>{id => <Nav id={id()} />}</Each>
        </View>
      </Scroll>
      <View class="px-2.5 py-2 border-t border-border">
        <Each of={utilityPages}>{id => <Nav id={id()} />}</Each>
      </View>
    </View>
    <View class={`flex-1 min-w-0 min-h-0 ${platform.os === "macos" ? "bg-background/72 dark:bg-background/78" : "bg-background"}`}>
      <View desktop={{ windowDrag: true }} class="shrink-0 px-5 justify-center"
        style={{ height: toolbarHeight(), paddingBottom: toolbarHeight() - toolbarCenter() * 2, paddingRight: Math.max(titleBar().right, 20) }}>
        <Text testID="page-title" role="header" class="text-2xl font-semibold text-foreground">{t(current())}</Text>
      </View>
      <Each of={preferencePages}>{id =>
        <If when={current() === id()}><PreferencesPage group={id()} model={preferences[id()]} /></If>
      }</Each>
      <If when={current() === "appearance"}><AppearancePage /></If>
      <If when={current() === "boot"}><StartupPage focus={props.focus} /></If>
      <If when={current() === "privacy"}><PrivacyPage /></If>
      <If when={current() === "apps"}><AppInspector inspector={inspector} /></If>
      <If when={current() === "folders"}><FoldersPage /></If>
      <If when={current() === "sensors"}><SensorsPage /></If>
      <If when={current() === "cleaning"}><CleaningPage /></If>
      <If when={current() === "system"}><SystemPage /></If>
      <If when={current() === "settings"}><ApplicationSettingsPage settings={settings} /></If>
    </View>
  </View>;
}

mount(() => {
  Application.setQuitMode("lastWindowClosed");
  const focus = signal(0);
  return <Window id="main" backdrop={platform.os === "macos" ? "sidebar" : "none"} title={t("brand")} titleBar={{ style: "hidden" }}
    minSize={{ width: 800, height: 600 }} defaultSize={{ width: 880, height: 660 }} restoreBounds
    onFocusChange={({ focused }) => { if (focused) focus.update(value => value + 1); }}>
    <App focus={focus()} />
  </Window>;
});
