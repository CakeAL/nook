import { effect, Image, mount, signal, Text, untracked, View } from "nsh";
import { Window, titleBar } from "nsh/desktop";
import { t } from "nsh/i18n";
import icon from "./assets/icon.png";
import { createPreferences } from "./src/pages/preference-model";
import { PreferencesPage } from "./src/pages/preferences";
import { installTheme } from "./src/ui/theme";

function App(props: { focus: number }) {
  installTheme();
  const preferences = createPreferences("screenshot");

  effect(() => {
    props.focus;
    untracked(() => void preferences.load());
  });

  return <View class="flex-1 flex-row bg-background">
    <View class="w-[200px] shrink-0 border-r border-border bg-sidebar">
      <View desktop={{ windowDrag: true }} style={{ height: Math.max(titleBar().height, 36) }} />
      <View class="px-3.5 pt-2 pb-4 flex-row items-center gap-2">
        <Image src={icon} style={{ width: 25, height: 25 }} />
        <Text class="text-base font-semibold text-foreground">{t("brand")}</Text>
      </View>
      <View class="mx-2.5 h-9 px-2.5 rounded-md justify-center bg-accent">
        <Text class="text-sm font-semibold text-accent-foreground">{t("screenshot")}</Text>
      </View>
    </View>
    <View class="flex-1 min-w-0 min-h-0">
      <View desktop={{ windowDrag: true }} class="px-5 justify-end pb-2"
        style={{ minHeight: Math.max(titleBar().height + 21, 57), paddingRight: Math.max(titleBar().right, 20) }}>
        <Text role="header" class="text-2xl font-semibold text-foreground">{t("screenshot")}</Text>
      </View>
      <PreferencesPage group="screenshot" model={preferences} />
    </View>
  </View>;
}

mount(() => {
  const focus = signal(0);
  return <Window id="main" title={t("brand")} titleBar={{ style: "hidden", height: 36 }}
    minSize={{ width: 800, height: 600 }} defaultSize={{ width: 880, height: 660 }} restoreBounds
    onFocusChange={({ focused }) => { if (focused) focus.update(value => value + 1); }}>
    <App focus={focus()} />
  </Window>;
});
