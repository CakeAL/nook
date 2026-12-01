import { announce, signal, Text, View } from "nsh";
import { t } from "nsh/i18n";
import { Mac } from "nook-native";
import { CommandDetails } from "../ui/command-details";
import { Button, Icon } from "../ui/controls";
import { Group, Note, PageScroll, Row } from "../ui/layout";
import { layoutMotion } from "../ui/theme";
import { message } from "./preference-model";

interface AppDetails {
  path: string;
  name: string;
  architectures: string[];
  quarantined: boolean;
  signature: "signed" | "adHoc" | "unsigned" | "unknown";
  signingDetails: string;
}

const signatureLabels: Record<AppDetails["signature"], string> = {
  signed: "signaturePresent",
  adHoc: "signatureAdHoc",
  unsigned: "signatureUnsigned",
  unknown: "unknown",
};

export function createAppInspector() {
  const app = signal<AppDetails | null>(null);
  const issue = signal("");
  const result = signal("");
  const busy = signal(false);
  const picking = signal(false);
  const finding = signal(true);
  let revision = 0;

  async function findLatest() {
    try {
      const data = await Mac.latestApp();
      if (revision === 0 && data) {
        layoutMotion();
        app.set(data as AppDetails);
      }
    } catch (failure) {
      if (revision === 0) issue.set(message(failure));
    } finally {
      finding.set(false);
    }
  }
  void findLatest();

  async function inspect(path: string) {
    const current = ++revision;
    busy.set(true);
    issue.set("");
    result.set("");
    try {
      const info = await Mac.inspectApp(path) as AppDetails;
      if (current === revision) {
        layoutMotion();
        app.set(info);
      }
    } catch (failure) {
      if (current === revision) {
        app.set(null);
        issue.set(message(failure));
      }
    } finally {
      if (current === revision) busy.set(false);
    }
  }

  async function choose() {
    if (picking()) return;
    picking.set(true);
    try {
      const path = await Mac.choosePath(false);
      if (path) await inspect(path);
    } catch (failure) {
      issue.set(message(failure));
    } finally {
      picking.set(false);
    }
  }

  function drop(uris: string[]) {
    const path = uris.find(uri => uri.startsWith("file://"));
    if (!path || busy() || picking()) return;
    try {
      void inspect(decodeURIComponent(new URL(path).pathname));
    } catch (failure) {
      issue.set(message(failure));
    }
  }

  async function extract() {
    const selected = app();
    if (!selected || busy()) return;
    busy.set(true);
    issue.set("");
    result.set("");
    try {
      const files = await Mac.extractIcon(selected.path) as { icns: string; iconset: string };
      result.set(`${t("extracted")} · ${files.icns.split("/").pop()} · ${files.iconset.split("/").pop()}`);
      announce(t("extracted"));
    } catch (failure) {
      issue.set(message(failure));
    } finally {
      busy.set(false);
    }
  }

  async function bypass() {
    const selected = app();
    if (!selected?.quarantined || selected.signature !== "unsigned" || busy()) return;
    busy.set(true);
    issue.set("");
    result.set("");
    try {
      app.set(await Mac.removeQuarantine(selected.path) as AppDetails);
      result.set(t("quarantineRemoved"));
      announce(t("quarantineRemoved"));
    } catch (failure) {
      issue.set(message(failure));
    } finally {
      busy.set(false);
    }
  }

  return { app, issue, result, busy, picking, finding, choose, drop, extract, bypass };
}

function shellQuote(path: string) {
  return "'" + path.replaceAll("'", "'\\''") + "'";
}

export function AppInspector(props: { inspector: ReturnType<typeof createAppInspector> }) {
  const { app, issue, result, busy, picking, finding, choose, drop, extract, bypass } = props.inspector;
  const hovered = signal(false);
  const command = () => {
    const selected = app();
    if (!selected) return "";
    const path = shellQuote(selected.path);
    return selected.signature === "unsigned" && selected.quarantined
      ? `sudo /usr/bin/xattr -d com.apple.quarantine ${path}`
      : `/usr/bin/codesign -dv --verbose=2 ${path}`;
  };
  return <PageScroll>
    <View class={`min-h-28 rounded-lg border items-center justify-center gap-2 p-4 ${hovered() ? "border-primary bg-accent" : "border-border bg-card"}`}
      onFileDrop={({ uris }) => { hovered.set(false); drop(uris); }} onFileDragEnter={() => hovered.set(true)} onFileDragLeave={() => hovered.set(false)}>
      <Icon name="apps" active={hovered()} />
      <Note message={t("dropApp")} />
      <Button testID="select-app" label={t("selectApp")} disabled={busy() || picking()} onPress={() => void choose()} />
    </View>
    <If when={app()}>
      {selected => <Group title={selected().name} detail={selected().path}>
        <Row label={t("architecture")}>
          <Text class="text-sm text-foreground">{selected().architectures.join(", ") || t("unknown")}</Text>
        </Row>
        <Row label={t("quarantine")}>
          <Text class="text-sm text-foreground">{t(selected().quarantined ? "present" : "absent")}</Text>
        </Row>
        <Row label={t("signature")} detail={selected().signingDetails} last>
          <Text class="text-sm text-foreground">{t(signatureLabels[selected().signature])}</Text>
        </Row>
      </Group>}
    </If>
    <If when={app()}>
      <View class="flex-row gap-2">
        <Button label={t("extract")} variant="primary" disabled={busy()} onPress={() => void extract()} />
        <If when={app()?.signature === "unsigned"}>
          <Button testID="bypass-signature" label={t("bypassSignature")} disabled={busy() || !app()?.quarantined} onPress={() => void bypass()} />
        </If>
      </View>
    </If>
    <If when={busy() || (finding() && !app())}><Note message={t("loading")} /></If>
    <If when={issue()}><Note message={issue()} error /></If>
    <If when={result()}><Note message={result()} /></If>
    <CommandDetails command={command()} empty={t("dropApp")} />
  </PageScroll>;
}
