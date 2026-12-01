import { announce, cleanup, signal, Text, View } from "nsh";
import { Radio, RadioGroup } from "nsh/base";
import { t } from "nsh/i18n";
import { Mac } from "nook-native";
import { CommandDetails } from "../ui/command-details";
import { Button } from "../ui/controls";
import { Group, Note, PageScroll, Row } from "../ui/layout";
import { layoutMotion } from "../ui/theme";
import { message } from "./preference-model";
import { size } from "./system";

const folderIDs = ["wallpapers", "dynamic", "recordings"];
const imacColors = [
  ["yellow", "#E3A024"], ["green", "#2E676B"], ["blue", "#3D637D"],
  ["red", "#CC3338"], ["purple", "#484D7C"], ["orange", "#BD542D"],
] as const;
const accentGroups: { name: string; hardware: boolean; colors: readonly (readonly [number, string, string])[] }[] = [
  { name: "systemColors", hardware: false, colors: [
    [-2, "multicolor", "#007AFF"], [4, "blue", "#007AFF"], [5, "purple", "#953D96"],
    [6, "pink", "#F74F9E"], [0, "red", "#E0383E"], [1, "orange", "#F7821B"],
    [2, "yellow", "#FFC726"], [3, "green", "#62BA46"], [-1, "graphite", "#989898"],
  ] as const },
  { name: "iMac 2021", hardware: true, colors: imacColors.map(([name, color], i) => [i + 3, name, color] as const) },
  { name: "iMac 2024", hardware: true, colors: imacColors.map(([name, color], i) => [i + 9, name, color] as const) },
  { name: "MacBook Neo", hardware: true, colors: [
    [15, "indigo", "#98A8D9"], [16, "citrus", "#B5D65A"], [17, "blush", "#FF7F99"],
  ] as const },
];
const multicolor = "linear-gradient(135deg, #F74F9E, #F7821B, #FFC726, #62BA46, #007AFF, #953D96)";
type Accent = { number: number; hardware: boolean; command: string | null };

interface Folder { path: string; bytes: number | null; complete: boolean }

function FolderRow(props: { id: string; last: boolean }) {
  const data = signal<Folder | null>(null);
  const error = signal("");
  const busy = signal(false);
  async function read() {
    if (busy()) return;
    busy.set(true);
    error.set("");
    try {
      const result = await Mac.folderInfo(props.id) as Folder;
      layoutMotion();
      data.set(result);
    } catch (failure) {
      error.set(message(failure));
    } finally {
      busy.set(false);
    }
  }
  async function open() {
    try {
      await Mac.openFolder(props.id);
    } catch (failure) {
      error.set(message(failure));
    }
  }
  void read();
  const detail = () => {
    const folder = data();
    if (error()) return error();
    if (!folder) return t("loading");
    const summary = folder.bytes === null ? t("notFound") :
      [size(folder.bytes), folder.complete ? "" : t("partialSize")].filter(Boolean).join(" · ");
    return `${folder.path}\n${summary}`;
  };
  return <Row label={t(props.id)} detail={detail()} last={props.last}>
    <Button label={t("refresh")} disabled={busy()} onPress={() => void read()} />
    <Button label={t("openFolder")} disabled={data()?.bytes == null} onPress={() => void open()} />
  </Row>;
}

function AccentPalette() {
  const selection = signal<Accent | null>(null);
  const status = signal("");
  const error = signal("");
  const busy = signal(true);
  let active = true;
  cleanup(() => { active = false; });

  async function read() {
    try {
      const current = await Mac.accentColor() as Accent;
      if (active) selection.set(current);
    } catch (failure) {
      if (active) error.set(message(failure));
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
      const current = await Mac.setAccentColor(number, hardware) as Accent;
      if (!active) return;
      selection.set(current);
      status.set(t("applied"));
      announce(t("applied"));
    } catch (failure) {
      if (!active) return;
      error.set(message(failure));
    } finally {
      if (active) busy.set(false);
    }
  }

  return <>
    <Group title={t("accent")} detail={t("restartNote")}>
      <Each of={accentGroups} key={group => group.name}>{(group, index) => {
        const label = () => group().hardware ? group().name : t(group().name);
        return <View class={`gap-2 px-4 py-3 ${index() === accentGroups.length - 1 ? "" : "border-b border-border"}`}>
          <Text class="text-xs font-medium text-muted-foreground">{label()}</Text>
          <RadioGroup class="flex-row flex-wrap gap-2" accessibilityLabel={label()}>
            <Each of={group().colors} key={color => color[0]}>{item => {
              const checked = () => selection()?.number === item()[0] && selection()?.hardware === group().hardware;
              return <Radio class="size-11 shrink-0 items-center justify-center rounded-xl border-2 border-transparent checked:border-ring hover:bg-muted active:opacity-75 focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-70"
                checked={checked()} disabled={busy()} accessibilityLabel={t(item()[1])}
                tooltip={<Text class="text-xs text-popover-foreground">{t(item()[1])}</Text>}
                testID={`accent-${group().hardware ? "hardware" : "system"}-${item()[0]}`}
                onChange={() => void apply(item()[0], group().hardware)}>
                <View class="size-9 items-center justify-center rounded-lg border border-black/15"
                  style={{ backgroundColor: item()[2], backgroundImage: item()[0] === -2 ? multicolor : undefined }}>
                  <If when={checked()}>
                    <View class="size-5 items-center justify-center rounded-full bg-black/60">
                      <Text class="text-xs font-semibold text-white">✓</Text>
                    </View>
                  </If>
                </View>
              </Radio>;
            }}</Each>
          </RadioGroup>
          <If when={index() === 2}><Text class="text-xs text-muted-foreground">{t("imacNote")}</Text></If>
        </View>;
      }}</Each>
      <If when={error() || status()}>
        <View class="border-t border-border px-4 py-2"><Note message={error() || status()} error={!!error()} /></View>
      </If>
    </Group>
    <CommandDetails command={selection()?.command ?? ""} empty={t(busy() ? "loading" : "unknown")} />
  </>;
}

export function FoldersPage() {
  return <PageScroll>
    <Group title={t("folderLocations")}>
      <Each of={folderIDs}>{(id, index) => <FolderRow id={id()} last={index() === folderIDs.length - 1} />}</Each>
    </Group>
    <AccentPalette />
  </PageScroll>;
}
