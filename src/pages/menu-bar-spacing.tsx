import { announce, cleanup, signal, Text, View } from "nsh";
import { t, type TranslationKey } from "nsh/i18n";
import {
  Mac,
  type MenuBarSpacingStatus,
  type SpacingChoice,
  type SpacingPreset,
} from "nook-native";
import { errorMessage } from "../lib/format";
import { Button, Icon, Segments, type IconName } from "../ui/controls";
import { Group, Note, Row } from "../ui/layout";

const presets: readonly SpacingChoice[] = ["system", "compact", "tighter"];
const labels: Record<SpacingPreset, TranslationKey> = {
  system: "default",
  compact: "spacingCompact",
  tighter: "spacingTighter",
  custom: "spacingCustom",
};
const widths: Record<SpacingChoice, number> = { system: 37, compact: 29, tighter: 25 };
const icons: IconName[] = ["apps", "screenshot", "folders", "system", "settings", "dock"];

export function MenuBarSpacing() {
  const state = signal<MenuBarSpacingStatus | null>(null);
  const draft = signal<SpacingChoice | null>(null);
  const busy = signal(false);
  const error = signal("");
  const saved = signal(false);
  let active = true;
  cleanup(() => { active = false; });

  const current = () => {
    const value = state();
    return value?.supported ? value : null;
  };
  const selection = () => draft() ?? current()?.preset ?? "system";
  const preview = (): SpacingChoice => {
    const selected = selection();
    return selected === "custom" ? "system" : selected;
  };

  async function load() {
    try {
      const next = await Mac.menuBarSpacing();
      if (active) state.set(next);
    } catch (failure) {
      if (active) error.set(errorMessage(failure));
    }
  }

  async function apply() {
    const previous = current();
    const next = draft();
    if (!previous?.host || !next || next === previous.preset || busy()) return;
    busy.set(true);
    error.set("");
    saved.set(false);
    try {
      const updated = await Mac.setMenuBarSpacing(next, previous.host);
      if (!active) return;
      state.set(updated);
      draft.set(null);
      saved.set(true);
      announce(t("applied"));
    } catch (failure) {
      if (!active) return;
      error.set(errorMessage(failure));
      await load();
    } finally {
      if (active) busy.set(false);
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
          <Text class="text-sm text-foreground">{t(labels[setting().preset ?? "system"])}</Text>
        </Row>
        <View class="gap-3 px-3 py-3">
          <View class="flex-row items-center justify-between gap-3">
            <Text class="text-sm text-foreground">{t("spacingPreview")}</Text>
            <Segments label={t("menuBarSpacing")} value={selection()} disabled={busy()} testID="spacing-preset"
              items={presets.map(value => ({ value, title: t(labels[value]) }))}
              onChange={value => { draft.set(value as SpacingChoice); saved.set(false); error.set(""); }} />
          </View>
          <View class="min-h-9 py-1.5 flex-row items-center justify-end rounded-md border border-border bg-muted px-2"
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
