import { signal, View } from "nsh";
import { t } from "nsh/i18n";
import { Mac } from "nook-native";
import { Button, Choice } from "../ui/controls";
import { Group, Note, PageScroll, Row } from "../ui/layout";
import { layoutMotion } from "../ui/theme";
import { message } from "./preference-model";
import { size } from "./system";

const folderIDs = ["wallpapers", "dynamic", "recordings"];
const accentGroups = [
  { id: "themeSystem", options: [
    [-2, "multicolor"], [0, "red"], [1, "orange"], [2, "yellow"], [3, "green"],
    [4, "blue"], [5, "purple"], [6, "pink"], [-1, "graphite"],
  ] as const },
  { id: "iMac 2021", options: [[3, "yellow"], [4, "green"], [5, "blue"], [6, "pink"], [7, "purple"], [8, "orange"]] as const },
  { id: "iMac 2024", options: [[9, "yellow"], [10, "green"], [11, "blue"], [12, "pink"], [13, "purple"], [14, "orange"]] as const },
  { id: "MacBook Neo", options: [[15, "indigo"], [16, "citrus"], [17, "blush"]] as const },
];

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

export function FoldersPage() {
  const selection = signal<{ group: number; number: string } | null>(null);
  const status = signal("");
  const error = signal("");
  const busy = signal(false);
  async function apply() {
    const current = selection();
    if (!current || busy()) return;
    busy.set(true);
    error.set("");
    status.set("");
    try {
      await Mac.setAccentColor(Number(current.number), current.group !== 0);
      status.set("applied");
    } catch (failure) {
      error.set(message(failure));
    } finally {
      busy.set(false);
    }
  }
  return <PageScroll>
    <Group title={t("folderLocations")}>
      <Each of={folderIDs}>{(id, index) => <FolderRow id={id()} last={index() === folderIDs.length - 1} />}</Each>
    </Group>
    <Group title={t("accent")} detail={t("restartNote")}>
      <Each of={accentGroups} key={group => group.id}>{(group, index) =>
        <Row label={index() === 0 ? t(group().id) : group().id} detail={index() === 2 ? t("imacNote") : undefined} last={index() === accentGroups.length - 1}>
          <Choice label={index() === 0 ? t(group().id) : group().id} value={selection()?.group === index() ? selection()!.number : null}
            placeholder={t("choose")} disabled={busy()} items={group().options.map(([number, name]) => ({ value: String(number), title: t(name) }))}
            onChange={number => { selection.set({ group: index(), number }); status.set(""); }} />
        </Row>
      }</Each>
    </Group>
    <View class="flex-row items-center justify-between gap-2">
      <Note message={error() || (status() ? t(status()) : "")} error={!!error()} />
      <Button label={t(busy() ? "applying" : "apply")} variant="primary" disabled={!selection() || busy()} onPress={() => void apply()} />
    </View>
  </PageScroll>;
}
