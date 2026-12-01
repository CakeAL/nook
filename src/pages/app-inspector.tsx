import { announce, signal, Text, View } from "nsh";
import { t } from "nsh/i18n";
import { Mac, type AppDetails, type SignatureKind } from "nook-native";
import { errorMessage } from "../lib/format";
import { CommandDetails } from "../ui/command-details";
import { Button, Icon } from "../ui/controls";
import { Group, Note, PageScroll, Row } from "../ui/layout";
import { controlMotion, layoutMotion } from "../ui/theme";

const signatureLabels: Record<SignatureKind, string> = {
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
        app.set(data);
      }
    } catch (failure) {
      if (revision === 0) issue.set(errorMessage(failure));
    } finally {
      if (revision === 0) finding.set(false);
    }
  }
  void findLatest();

  async function inspect(path: string) {
    const current = ++revision;
    busy.set(true);
    finding.set(false);
    issue.set("");
    result.set("");
    try {
      const info = await Mac.inspectApp(path);
      if (current === revision) {
        layoutMotion();
        app.set(info);
      }
    } catch (failure) {
      if (current === revision) {
        app.set(null);
        issue.set(errorMessage(failure));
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
      issue.set(errorMessage(failure));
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
      issue.set(errorMessage(failure));
    }
  }

  async function extract() {
    const selected = app();
    if (!selected || busy()) return;
    busy.set(true);
    issue.set("");
    result.set("");
    try {
      const files = await Mac.extractIcon(selected.path);
      result.set(`${t("extracted")} · ${files.icns.split("/").pop()} · ${files.iconset.split("/").pop()}`);
      announce(t("extracted"));
    } catch (failure) {
      issue.set(errorMessage(failure));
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
      app.set(await Mac.removeQuarantine(selected.path));
      result.set(t("quarantineRemoved"));
      announce(t("quarantineRemoved"));
    } catch (failure) {
      issue.set(errorMessage(failure));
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
  const hovered = signal(false);
  const command = () => {
    const selected = props.inspector.app();
    if (!selected) return "";
    const path = shellQuote(selected.path);
    return selected.signature === "unsigned" && selected.quarantined
      ? `sudo /usr/bin/xattr -d com.apple.quarantine ${path}`
      : `/usr/bin/codesign -dv --verbose=2 ${path}`;
  };
  return <PageScroll>
    <View class={`min-h-28 rounded-lg border items-center justify-center gap-2 p-4 ${controlMotion} ${hovered() ? "border-primary bg-accent" : "border-border bg-card"}`}
      onFileDrop={({ uris }) => { hovered.set(false); props.inspector.drop(uris); }}
      onFileDragEnter={() => hovered.set(true)}
      onFileDragLeave={() => hovered.set(false)}>
      <Icon name="apps" active={hovered()} />
      <Note message={t("dropApp")} />
      <Button testID="select-app" label={t("selectApp")} disabled={props.inspector.busy() || props.inspector.picking()} onPress={() => void props.inspector.choose()} />
    </View>
    <If when={props.inspector.app()}>
      {selected => <>
        <Group title={selected().name} detail={selected().path}>
          <Row label={t("architecture")}>
            <Text class="text-sm text-foreground">{selected().architectures.join(", ") || t("unknown")}</Text>
          </Row>
          <Row label={t("quarantine")}>
            <Text class="text-sm text-foreground">{t(selected().quarantined ? "present" : "absent")}</Text>
          </Row>
          <Row label={t("signature")} detail={selected().signingDetails} last>
            <Text class="text-sm text-foreground">{t(signatureLabels[selected().signature])}</Text>
          </Row>
        </Group>
        <View class="flex-row gap-2">
          <Button label={t("extract")} variant="primary" disabled={props.inspector.busy()} onPress={() => void props.inspector.extract()} />
          <If when={selected().signature === "unsigned"}>
            <Button testID="bypass-signature" label={t("bypassSignature")} disabled={props.inspector.busy() || !selected().quarantined} onPress={() => void props.inspector.bypass()} />
          </If>
        </View>
      </>}
    </If>
    <If when={props.inspector.busy() || (props.inspector.finding() && !props.inspector.app())}><Note message={t("loading")} /></If>
    <If when={props.inspector.issue()}><Note message={props.inspector.issue()} error /></If>
    <If when={props.inspector.result()}><Note message={props.inspector.result()} /></If>
    <CommandDetails command={command()} empty={t("dropApp")} />
  </PageScroll>;
}
