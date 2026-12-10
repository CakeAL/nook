import { announce, cleanup, computed, effect, signal, Text, untracked, View } from "nsh";
import { t, type TranslationKey } from "nsh/i18n";
import {
  Mac, type AccentColorInfo, type ScrollEdgeApp, type ScrollEdgePreferences, type ScrollEdgeStyle,
} from "nook-native";
import transparent from "../../assets/scroll-edge/transparent.jpg";
import softer from "../../assets/scroll-edge/softer.jpg";
import standard from "../../assets/scroll-edge/standard.jpg";
import { errorMessage } from "../lib/format";
import { CommandDetails } from "../ui/command-details";
import { Button, Choice, ImageChoices, SwatchGroup } from "../ui/controls";
import { Group, Note, PageScroll, Row } from "../ui/layout";
import { layoutMotion } from "../ui/theme";

const imacColors = [
  ["yellow", "#E3A024"], ["green", "#2E676B"], ["blue", "#3D637D"],
  ["red", "#CC3338"], ["purple", "#484D7C"], ["orange", "#BD542D"],
] as const;
const multicolor = "linear-gradient(135deg, #F74F9E, #F7821B, #FFC726, #62BA46, #007AFF, #953D96)";
type AccentGroup = {
  note?: TranslationKey;
  colors: readonly (readonly [number, TranslationKey, string])[];
} & ({ hardware: true; name: string } | { hardware: false; name: TranslationKey });
const accentGroups: AccentGroup[] = [
  { name: "systemColors", hardware: false, colors: [
    [-2, "multicolor", "#007AFF"], [4, "blue", "#007AFF"], [5, "purple", "#953D96"],
    [6, "pink", "#F74F9E"], [0, "red", "#E0383E"], [1, "orange", "#F7821B"],
    [2, "yellow", "#FFC726"], [3, "green", "#62BA46"], [-1, "graphite", "#989898"],
  ] as const },
  { name: "iMac 2021", hardware: true, colors: imacColors.map(([name, color], i) => [i + 3, name, color] as const) },
  { name: "iMac 2024", hardware: true, note: "imacNote", colors: imacColors.map(([name, color], i) => [i + 9, name, color] as const) },
  { name: "MacBook Neo", hardware: true, colors: [
    [15, "indigo", "#98A8D9"], [16, "citrus", "#B5D65A"], [17, "blush", "#FF7F99"],
  ] as const },
];

function AccentPalette() {
  const selection = signal<AccentColorInfo | null>(null);
  const status = signal("");
  const error = signal("");
  const busy = signal(true);
  let active = true;
  cleanup(() => { active = false; });

  async function read() {
    try {
      const current = await Mac.accentColor();
      if (active) selection.set(current);
    } catch (failure) {
      if (active) error.set(errorMessage(failure));
    } finally {
      if (active) busy.set(false);
    }
  }
  void read();

  async function apply(number: number, hardware: boolean) {
    if (busy()) return;
    busy.set(true);
    error.set("");
    status.set("");
    try {
      const current = await Mac.setAccentColor(number, hardware);
      if (!active) return;
      selection.set(current);
      status.set(t("applied"));
      announce(t("applied"));
    } catch (failure) {
      if (!active) return;
      error.set(errorMessage(failure));
    } finally {
      if (active) busy.set(false);
    }
  }

  return <>
    <Group title={t("accent")} detail={t("restartNote")}>
      <Each of={accentGroups} key={group => group.name}>{(group, index) => {
        const label = () => {
          const value = group();
          return value.hardware ? value.name : t(value.name);
        };
        const items = () => group().colors.map(([id, name, color]) => ({
          id,
          label: t(name),
          color,
          backgroundImage: id === -2 ? multicolor : undefined,
        }));
        const selectedId = () => selection()?.hardware === group().hardware ? (selection()?.number ?? null) : null;
        return <View class={`gap-2 px-4 py-3 ${index() === accentGroups.length - 1 ? "" : "border-b border-border"}`}>
          <Text class="text-xs font-medium text-muted-foreground">{label()}</Text>
          <SwatchGroup label={label()} items={items()} selectedId={selectedId()} disabled={busy()}
            testIDPrefix={`accent-${group().hardware ? "hardware" : "system"}`}
            onSelect={id => void apply(id, group().hardware)} />
          <If when={group().note}>{note => <Text class="text-xs text-muted-foreground">{t(note())}</Text>}</If>
        </View>;
      }}</Each>
      <If when={error() || status()}>
        <View class="border-t border-border px-4 py-2"><Note message={error() || status()} error={!!error()} /></View>
      </If>
    </Group>
    <CommandDetails command={selection()?.command ?? ""} empty={t(busy() ? "loading" : "unknown")} />
  </>;
}

const previewPath = "/System/Applications/Preview.app";
const scrollEdgeOptions = [
  { value: "transparent", title: "scrollEdgeTransparent", image: transparent },
  { value: "softer", title: "scrollEdgeSofter", image: softer },
  { value: "standard", title: "scrollEdgeStandard", image: standard },
] as const;

type AppTarget = { path: string; app: ScrollEdgeApp };
type ScrollEdgeSettingsState = { global: ScrollEdgePreferences; target: AppTarget | null };

function hasOverride(value: ScrollEdgePreferences) {
  return value.background !== "default" || value.effect !== "default";
}

function effectiveStyle(global: ScrollEdgePreferences, app?: ScrollEdgePreferences): ScrollEdgeStyle | null {
  const background = app && app.background !== "default" ? app.background : global.background;
  const effect = app && app.effect !== "default" ? app.effect : global.effect;
  if (effect === "disabled") return "transparent";
  if (background === "invalid" || effect === "invalid") return null;
  return background === "disabled" ? "softer" : "standard";
}

function ScrollEdgeSettings() {
  const settings = signal<ScrollEdgeSettingsState | null | undefined>(undefined);
  const otherApp = signal<{ path: string; name: string } | null>(null);
  const pending = signal<ScrollEdgeStyle | null | undefined>(undefined);
  const busy = signal(false);
  const error = signal("");
  const saved = signal(false);
  let active = true;
  cleanup(() => { active = false; });

  const scope = () => {
    const target = settings()?.target;
    return !target ? "global" : target.path === previewPath ? "preview" : "other";
  };
  const scopes = () => {
    const items = [
      { value: "preview", title: t("scrollEdgePreview") },
      { value: "global", title: t("scrollEdgeGlobal") },
    ];
    const other = otherApp();
    if (other) items.push({ value: "other", title: other.name });
    items.push({ value: "browse", title: t("scrollEdgeChooseApp") });
    return items;
  };
  const options = () => scrollEdgeOptions.map(item => ({ ...item, title: t(item.title) }));
  const appPreferences = () => settings()?.target?.app.preferences;
  const commands = computed(() => {
    const current = settings();
    if (!current) return "";
    const app = current.target?.app;
    return Mac.scrollEdgeCommands(app?.bundleId ?? null, app?.preferences ?? current.global);
  });
  const hasAppOverride = () => {
    const prefs = appPreferences();
    return !!prefs && hasOverride(prefs);
  };
  const selectedStyle = () => {
    const current = settings();
    if (!current) return null;
    const draft = pending();
    if (draft === null) return current.target ? null : "standard";
    if (draft !== undefined) return draft;
    if (current.target && !hasAppOverride()) return null;
    return effectiveStyle(current.global, appPreferences());
  };
  const inheritedStyle = () => {
    const current = settings();
    if (!current?.target || hasAppOverride()) return "";
    const style = effectiveStyle(current.global);
    const title = style ? options().find(item => item.value === style)?.title : undefined;
    return title ? t("scrollEdgeInheritedStyle", { style: title }) : t("scrollEdgeFollowingGlobal");
  };

  async function run(action: () => Promise<void>) {
    if (busy()) return;
    busy.set(true);
    layoutMotion();
    error.set("");
    saved.set(false);
    try {
      await action();
    } catch (failure) {
      if (!active) return;
      const message = errorMessage(failure);
      layoutMotion();
      error.set(message);
      announce(message);
    } finally {
      if (active) {
        pending.set(undefined);
        busy.set(false);
      }
    }
  }

  function read() {
    return run(async () => {
      const current = settings();
      const path = current ? current.target?.path : previewPath;
      const global = await Mac.scrollEdgePreferences();
      if (!active) return;
      const target = global && path ? { path, app: await Mac.scrollEdgeApp(path) } : null;
      if (!active) return;
      layoutMotion();
      settings.set(global ? { global, target } : null);
    });
  }
  effect(() => untracked(() => { void read(); }));

  function chooseScope(value: string) {
    const current = settings();
    if (!current || value === scope()) return;
    return run(async () => {
      const path = value === "browse" ? await Mac.choosePath(false)
        : value === "other" ? otherApp()?.path : value === "preview" ? previewPath : null;
      if (!active || (value !== "global" && !path)) return;
      const global = await Mac.scrollEdgePreferences();
      if (!active || !global) return;
      const target = path ? { path, app: await Mac.scrollEdgeApp(path) } : null;
      if (!active) return;
      layoutMotion();
      if (value === "browse" && target && target.path !== previewPath) {
        otherApp.set({ path: target.path, name: target.app.name });
      }
      settings.set({ global, target });
    });
  }

  function apply(style: ScrollEdgeStyle | null) {
    const current = settings();
    if (!current) return;
    return run(async () => {
      const target = current.target;
      pending.set(style);
      const confirmed = await Mac.setScrollEdgeStyle(target?.app.bundleId ?? null, target?.app.preferences ?? current.global, style);
      if (!active) return;
      layoutMotion();
      settings.set(target
        ? { ...current, target: { ...target, app: { ...target.app, preferences: confirmed } } }
        : { ...current, global: confirmed });
      saved.set(true);
      announce(t("applied"));
    });
  }

  return <Group title={t("scrollEdgeTitle")} detail={settings() ? t("scrollEdgeNote") : undefined}>
    <If when={settings()}>{current => <>
      <Row label={t("scrollEdgeTarget")}>
        <Choice label={t("scrollEdgeTarget")} value={scope()} items={scopes()}
          placeholder={t("scrollEdgeChooseApp")} disabled={busy()} onChange={value => void chooseScope(value)} />
      </Row>
      <View class="gap-2 px-3 py-3">
        <ImageChoices label={t("scrollEdgeTitle")} items={options()} value={selectedStyle()}
          disabled={busy() && pending() === undefined} testID="scroll-edge" onChange={style => void apply(style)} />
        <If when={saved() || inheritedStyle() || hasOverride(current().target?.app.preferences ?? current().global)}>
          <View class="min-h-8 flex-row items-center justify-between gap-2">
            <View class="flex-1 min-w-0"><Note message={inheritedStyle() || (saved() ? t("applied") : "")} /></View>
            <If when={hasOverride(current().target?.app.preferences ?? current().global)}>
              <Button label={t(current().target ? "scrollEdgeFollowGlobal" : "scrollEdgeReset")} variant="plain"
                disabled={busy()} onPress={() => void apply(null)} />
            </If>
          </View>
        </If>
      </View>
      <View class="border-t border-border px-3 py-2">
        <CommandDetails command={commands()} empty={t("invalid")} testID="scroll-edge-commands" />
      </View>
    </>}</If>
    <If when={settings() === null || (settings() === undefined && busy())}>
      <View class="px-3 py-2"><Note message={t(settings() === null ? "scrollEdgeUnavailable" : "readLoading")} /></View>
    </If>
    <If when={error()}>
      <View class={`flex-row items-center justify-between gap-2 px-3 py-2 ${settings() ? "border-t border-border" : ""}`}>
        <View class="flex-1 min-w-0"><Note message={error()} error /></View>
        <Button label={t("retry")} onPress={() => void read()} disabled={busy()} />
      </View>
    </If>
  </Group>;
}

export function AppearancePage() {
  return <PageScroll>
    <ScrollEdgeSettings />
    <AccentPalette />
  </PageScroll>;
}
