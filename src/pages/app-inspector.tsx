import { announce, signal, Text, View } from "nsh";
import { t } from "nsh/i18n";
import { Mac } from "nook-native";
import { Button, Icon } from "../ui/controls";
import { Group, Note, PageScroll, Row } from "../ui/layout";
import { layoutMotion } from "../ui/theme";
import { message } from "./preference-model";

interface AppDetails {
  path: string;
  name: string;
  architectures: string[];
  quarantined: boolean;
  signingDetails: string;
}

export function AppInspector() {
  const app = signal<AppDetails | null>(null);
  const issue = signal("");
  const result = signal("");
  const busy = signal(false);
  const picking = signal(false);
  const hovered = signal(false);
  let revision = 0;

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
    hovered.set(false);
    const path = uris.find(uri => uri.startsWith("file://"));
    if (!path || busy()) return;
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

  async function openPrivacy() {
    try {
      await Mac.openPrivacySettings();
    } catch (failure) {
      issue.set(message(failure));
    }
  }

  return <PageScroll>
    <View class={`min-h-28 rounded-lg border items-center justify-center gap-2 p-4 ${hovered() ? "border-primary bg-accent" : "border-border bg-card"}`}
      onFileDrop={({ uris }) => drop(uris)} onFileDragEnter={() => hovered.set(true)} onFileDragLeave={() => hovered.set(false)}>
      <Icon name="apps" active={hovered()} />
      <Note message={t("dropApp")} />
      <Button label={t("selectApp")} disabled={busy() || picking()} onPress={() => void choose()} />
    </View>
    <If when={app()}>
      {selected => <Group title={selected().name} detail={selected().path}>
        <Row label={t("architecture")}>
          <Text class="text-sm text-foreground">{selected().architectures.join(", ") || t("unknown")}</Text>
        </Row>
        <Row label={t("quarantine")}>
          <Text class="text-sm text-foreground">{t(selected().quarantined ? "present" : "absent")}</Text>
        </Row>
        <Row label={t("signature")} detail={selected().signingDetails || t("unknown")} last />
      </Group>}
    </If>
    <If when={app()}>
      <View class="flex-row gap-2">
        <Button label={t("extract")} variant="primary" disabled={busy()} onPress={() => void extract()} />
        <Button label={t("privacyOpen")} onPress={() => void openPrivacy()} />
      </View>
    </If>
    <If when={busy()}><Note message={t("loading")} /></If>
    <If when={issue()}><Note message={issue()} error /></If>
    <If when={result()}><Note message={result()} /></If>
  </PageScroll>;
}
