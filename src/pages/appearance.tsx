import { announce, cleanup, signal, Text, View } from "nsh";
import { t, type TranslationKey } from "nsh/i18n";
import {
  Mac, type AccentColorInfo, type ScrollEdgeApp, type ScrollEdgePreference,
  type ScrollEdgePreferences, type ScrollEdgeValue,
} from "nook-native";
import { errorMessage } from "../lib/format";
import { CommandDetails } from "../ui/command-details";
import { Button, Choice, SwatchGroup } from "../ui/controls";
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

const scrollEdgeValues = ["default", "enabled", "disabled"] as const;

function ScrollEdgeChoice(props: {
  label: string;
  preference: ScrollEdgePreference;
  value: ScrollEdgeValue;
  app?: boolean;
  disabled: boolean;
  onChange: (value: ScrollEdgeValue) => void;
}) {
  const items = () => [
    { value: "default", title: t(props.app ? "scrollEdgeFollowGlobal" : "default") },
    { value: "enabled", title: t(props.preference === "background" ? "scrollEdgeStandard" : "on") },
    { value: "disabled", title: t(props.preference === "background" ? "scrollEdgeSofter" : "off") },
  ];
  return <Choice label={props.label} items={items()} size="wide"
    value={props.value === "invalid" ? null : props.value} placeholder={t("invalid")} disabled={props.disabled}
    onChange={value => {
      const next = scrollEdgeValues.find(item => item === value);
      if (next !== undefined && next !== props.value) props.onChange(next);
    }} />;
}

function ScrollEdgeSettings() {
  const preferences = signal<ScrollEdgePreferences | null | undefined>(undefined);
  const selected = signal<{ path: string; app: ScrollEdgeApp } | null>(null);
  const busy = signal(false);
  const error = signal("");
  const saved = signal(false);
  let active = true;
  cleanup(() => { active = false; });

  async function run(action: () => Promise<void>) {
    if (busy()) return;
    layoutMotion();
    busy.set(true);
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
      if (active) busy.set(false);
    }
  }

  function read() {
    return run(async () => {
      const result = await Mac.scrollEdgePreferences();
      const path = selected()?.path;
      if (!active) return;
      layoutMotion();
      preferences.set(result);
      if (result && path) {
        const app = await Mac.scrollEdgeApp(path);
        if (active) selected.set({ path, app });
      }
    });
  }
  void read();

  function chooseApp() {
    return run(async () => {
      const path = await Mac.choosePath(false);
      if (!active || !path) return;
      const app = await Mac.scrollEdgeApp(path);
      if (!active) return;
      layoutMotion();
      selected.set({ path, app });
      announce(app.name);
    });
  }

  function apply(preference: ScrollEdgePreference, value: ScrollEdgeValue, appSpecific = false) {
    const global = preferences();
    const app = appSpecific ? selected() : null;
    if (!global || (appSpecific && !app)) return;
    return run(async () => {
      const confirmed = await Mac.setScrollEdgePreference(
        preference, app?.app.bundleId ?? null, app?.app.effect ?? global[preference], value,
      );
      if (!active) return;
      layoutMotion();
      if (app) selected.set({ ...app, app: { ...app.app, effect: confirmed } });
      else preferences.set({ ...global, [preference]: confirmed });
      saved.set(true);
      announce(t("applied"));
    });
  }

  return <Group title={t("scrollEdgeTitle")} detail={preferences() ? t("scrollEdgeNote") : undefined}>
    <If when={preferences()}>{current => <>
      <Row label={t("scrollEdgeBackground")} detail={t("scrollEdgeBackgroundNote")}>
        <ScrollEdgeChoice label={t("scrollEdgeBackground")} preference="background" value={current().background}
          disabled={busy()} onChange={value => void apply("background", value)} />
      </Row>
      <Row label={t("scrollEdgeEffect")} detail={t("scrollEdgeEffectNote")}>
        <ScrollEdgeChoice label={t("scrollEdgeEffect")} preference="effect" value={current().effect}
          disabled={busy()} onChange={value => void apply("effect", value)} />
      </Row>
      <Row label={t("scrollEdgePerApp")} detail={t("scrollEdgePerAppNote")} last={!selected()}>
        <Button label={t("scrollEdgeChooseApp")} onPress={() => void chooseApp()} disabled={busy()} />
      </Row>
      <If when={selected()}>{selection =>
        <Row label={selection().app.name} detail={selection().app.bundleId} last>
          <ScrollEdgeChoice label={t("scrollEdgeAppEffect", { name: selection().app.name })}
            preference="effect" value={selection().app.effect} app disabled={busy()}
            onChange={value => void apply("effect", value, true)} />
        </Row>
      }</If>
    </>}</If>
    <If when={preferences() === null || (preferences() === undefined && busy())}>
      <View class="px-3 py-2"><Note message={t(preferences() === null ? "scrollEdgeUnavailable" : "readLoading")} /></View>
    </If>
    <If when={error() || saved()}>
      <View class={`flex-row items-center justify-between gap-2 px-3 py-2 ${preferences() ? "border-t border-border" : ""}`}>
        <View class="flex-1 min-w-0"><Note message={error() || t("applied")} error={!!error()} /></View>
        <If when={error()}><Button label={t("retry")} onPress={() => void read()} disabled={busy()} /></If>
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
