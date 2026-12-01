import { announce, cleanup, signal, Text, View } from "nsh";
import { t } from "nsh/i18n";
import { Mac, type AccentColorInfo, type FolderId, type FolderInfo } from "nook-native";
import { errorMessage, formatBytes } from "../lib/format";
import { CommandDetails } from "../ui/command-details";
import { Button, SwatchGroup } from "../ui/controls";
import { Group, Note, PageScroll, Row } from "../ui/layout";
import { layoutMotion } from "../ui/theme";

const folderIDs: readonly FolderId[] = ["wallpapers", "dynamic", "recordings"];
const imacColors = [
  ["yellow", "#E3A024"], ["green", "#2E676B"], ["blue", "#3D637D"],
  ["red", "#CC3338"], ["purple", "#484D7C"], ["orange", "#BD542D"],
] as const;
const multicolor = "linear-gradient(135deg, #F74F9E, #F7821B, #FFC726, #62BA46, #007AFF, #953D96)";
const accentGroups: {
  name: string;
  hardware: boolean;
  note?: string;
  colors: readonly (readonly [number, string, string])[];
}[] = [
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

function FolderRow(props: { id: FolderId; last: boolean }) {
  const data = signal<FolderInfo | null>(null);
  const error = signal("");
  const busy = signal(false);
  let active = true;
  cleanup(() => { active = false; });

  async function read() {
    if (busy()) return;
    busy.set(true);
    error.set("");
    try {
      const result = await Mac.folderInfo(props.id);
      if (!active) return;
      layoutMotion();
      data.set(result);
    } catch (failure) {
      if (active) error.set(errorMessage(failure));
    } finally {
      if (active) busy.set(false);
    }
  }
  async function open() {
    try {
      await Mac.openFolder(props.id);
    } catch (failure) {
      if (active) error.set(errorMessage(failure));
    }
  }
  void read();
  const detail = () => {
    const folder = data();
    if (error()) return error();
    if (!folder) return t("loading");
    const summary = folder.bytes == null ? t("notFound") :
      [formatBytes(folder.bytes), folder.complete ? "" : t("partialSize")].filter(Boolean).join(" · ");
    return `${folder.path}\n${summary}`;
  };
  return <Row label={t(props.id)} detail={detail()} last={props.last}>
    <Button label={t("refresh")} disabled={busy()} onPress={() => void read()} />
    <Button label={t("openFolder")} disabled={data()?.bytes == null} onPress={() => void open()} />
  </Row>;
}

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
        const label = () => group().hardware ? group().name : t(group().name);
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

export function FoldersPage() {
  return <PageScroll>
    <Group title={t("folderLocations")}>
      <Each of={folderIDs}>{(id, index) => <FolderRow id={id()} last={index() === folderIDs.length - 1} />}</Each>
    </Group>
    <AccentPalette />
  </PageScroll>;
}
