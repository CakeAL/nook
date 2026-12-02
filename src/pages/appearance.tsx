import { announce, cleanup, signal, Text, View } from "nsh";
import { t, type TranslationKey } from "nsh/i18n";
import { Mac, type AccentColorInfo } from "nook-native";
import { errorMessage } from "../lib/format";
import { CommandDetails } from "../ui/command-details";
import { SwatchGroup } from "../ui/controls";
import { Group, Note, PageScroll } from "../ui/layout";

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

export function AppearancePage() {
  return <PageScroll>
    <AccentPalette />
  </PageScroll>;
}
