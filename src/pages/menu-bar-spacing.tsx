import { announce, signal, Text, View } from "nsh";
import { t } from "nsh/i18n";
import { Mac } from "nook-native";
import { Button, Icon, Segments, type IconName } from "../ui/controls";
import { Group, Note, Row } from "../ui/layout";
import { message } from "./preference-model";

const presets = ["system", "compact", "tighter"] as const;
type Preset = (typeof presets)[number];
const labels = { system: "default", compact: "spacingCompact", tighter: "spacingTighter", custom: "spacingCustom" };
const widths: Record<Preset, number> = { system: 37, compact: 29, tighter: 25 };
const icons: IconName[] = ["apps", "screenshot", "folders", "system", "settings", "dock"];

type Spacing = { supported: false } | {
  supported: true;
  preset: Preset | "custom";
  host: [number | null, number | null];
  hasSharedOverrides: boolean;
};

export function MenuBarSpacing() {
  const state = signal<Spacing | null>(null);
  const draft = signal<Preset | null>(null);
  const busy = signal(false);
  const error = signal("");
  const saved = signal(false);
  const current = () => {
    const value = state();
    return value?.supported ? value : null;
  };
  const selection = () => draft() ?? current()?.preset ?? "system";
  const preview = () => {
    const selected = selection();
    return selected === "custom" ? "system" : selected;
  };

  async function load() {
    try {
      state.set(await Mac.menuBarSpacing() as Spacing);
    } catch (failure) {
      error.set(message(failure));
    }
  }

  async function apply() {
    const previous = current();
    const next = draft();
    if (!previous || !next || next === previous.preset || busy()) return;
    busy.set(true);
    error.set("");
    saved.set(false);
    try {
      state.set(await Mac.setMenuBarSpacing(next, previous.host) as Spacing);
      draft.set(null);
      saved.set(true);
      announce(t("applied"));
    } catch (failure) {
      error.set(message(failure));
      await load();
    } finally {
      busy.set(false);
    }
  }

  void load();
  return <Group title={t("menuBarSpacing")} detail={t("spacingAbout")}>
    <If when={current()} else={
      <View class="px-3 py-2">
        <Note error={!!error()} message={error() || t(state() ? "spacingUnsupported" : "readLoading")} />
      </View>
    }>
      {setting => <>
        <Row label={t("current")} detail={setting().hasSharedOverrides ? t("spacingSharedOverrides") : undefined}>
          <Text class="text-sm text-foreground">{t(labels[setting().preset])}</Text>
        </Row>
        <View class="gap-3 px-3 py-3">
          <View class="flex-row items-center justify-between gap-3">
            <Text class="text-sm text-foreground">{t("spacingPreview")}</Text>
            <Segments label={t("menuBarSpacing")} value={selection()} disabled={busy()} testID="spacing-preset"
              items={presets.map(value => ({ value, title: t(labels[value]) }))}
              onChange={value => { draft.set(value as Preset); saved.set(false); error.set(""); }} />
          </View>
          <View class="h-9 flex-row items-center justify-end rounded-md border border-border bg-muted px-2"
            accessibilityLabel={t("spacingPreviewLabel", { preset: t(labels[preview()]) })} role="image">
            <Each of={icons}>{name =>
              <View class="items-center justify-center" style={{ width: widths[preview()] }}>
                <Icon name={name()} />
              </View>
            }</Each>
          </View>
          <View class="flex-row items-center justify-between gap-3">
            <View class="flex-1 min-w-0">
              <Note error={!!error()} message={error() || (saved() ? t("spacingSaved") : t("spacingRefresh"))} />
            </View>
            <Button label={t(busy() ? "applying" : "apply")} variant="primary"
              testID="apply-menu-spacing" disabled={!draft() || draft() === setting().preset || busy()}
              onPress={() => void apply()} />
          </View>
        </View>
      </>}
    </If>
  </Group>;
}
