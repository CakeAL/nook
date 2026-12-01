import { cleanup, signal } from "nsh";
import { t } from "nsh/i18n";
import { Mac, type FolderId, type FolderInfo } from "nook-native";
import { errorMessage, formatBytes } from "../lib/format";
import { Button } from "../ui/controls";
import { Group, PageScroll, Row } from "../ui/layout";
import { layoutMotion } from "../ui/theme";

const folderIDs: readonly FolderId[] = [
  "wallpapers",
  "dynamic",
  "recordings",
  "iosBackups",
  "xcodeDerivedData",
  "coreSimulator",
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

export function FoldersPage() {
  return <PageScroll>
    <Group title={t("folderLocations")}>
      <Each of={folderIDs}>{(id, index) => <FolderRow id={id()} last={index() === folderIDs.length - 1} />}</Each>
    </Group>
  </PageScroll>;
}
