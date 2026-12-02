import { announce, signal, Text, View } from "nsh";
import { t, type TranslationKey } from "nsh/i18n";
import { Mac, type AppDataLocation, type AppDetails, type SignatureKind, type TccService } from "nook-native";
import { errorMessage, formatBytes } from "../lib/format";
import { CommandDetails } from "../ui/command-details";
import { Button, Choice, Confirm, Disclosure, Icon } from "../ui/controls";
import { Group, Note, PageScroll, Row } from "../ui/layout";
import { controlMotion, layoutMotion } from "../ui/theme";

const signatureLabels: Record<SignatureKind, TranslationKey> = {
  signed: "signaturePresent",
  adHoc: "signatureAdHoc",
  unsigned: "signatureUnsigned",
  unknown: "unknown",
};

const tccServices: { value: TccService; label: TranslationKey }[] = [
  { value: "all", label: "tccAll" },
  { value: "camera", label: "tccCamera" },
  { value: "microphone", label: "tccMicrophone" },
  { value: "screenCapture", label: "tccScreenCapture" },
  { value: "accessibility", label: "tccAccessibility" },
];

const categoryLabels: Partial<Record<string, TranslationKey>> = {
  applicationSupport: "catApplicationSupport",
  preferences: "catPreferences",
  caches: "catCaches",
  containers: "catContainers",
  launchAgents: "catLaunchAgents",
};

export function createAppInspector() {
  const app = signal<AppDetails | null>(null);
  const locations = signal<AppDataLocation[]>([]);
  const locationsBusy = signal(false);
  const tccService = signal<TccService>("all");
  const confirmAction = signal<"resign" | "tcc" | null>(null);
  const issue = signal("");
  const result = signal("");
  const busy = signal(false);
  const picking = signal(false);
  const finding = signal(true);
  let revision = 0;

  async function loadLocations(bundleId: string | null | undefined, currentRevision: number) {
    locations.set([]);
    if (!bundleId) return;
    locationsBusy.set(true);
    try {
      const items = await Mac.appDataLocations(bundleId);
      if (currentRevision === revision) locations.set(items);
    } catch {
      if (currentRevision === revision) locations.set([]);
    } finally {
      if (currentRevision === revision) locationsBusy.set(false);
    }
  }

  async function findLatest() {
    try {
      const data = await Mac.latestApp();
      if (revision === 0 && data) {
        layoutMotion();
        app.set(data);
        void loadLocations(data.bundleId, 0);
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
    locations.set([]);
    try {
      const info = await Mac.inspectApp(path);
      if (current === revision) {
        layoutMotion();
        app.set(info);
        void loadLocations(info.bundleId, current);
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

  async function resign() {
    const selected = app();
    if (!selected || busy()) return;
    busy.set(true);
    issue.set("");
    result.set("");
    try {
      const updated = await Mac.resignAdhoc(selected.path);
      app.set(updated);
      result.set(t("resignDone"));
      announce(t("resignDone"));
    } catch (failure) {
      issue.set(errorMessage(failure));
    } finally {
      busy.set(false);
    }
  }

  async function resetPrivacy() {
    const bundleId = app()?.bundleId;
    if (!bundleId || busy()) return;
    busy.set(true);
    issue.set("");
    result.set("");
    try {
      await Mac.resetAppPrivacy(bundleId, tccService());
      result.set(t("tccResetDone"));
      announce(t("tccResetDone"));
    } catch (failure) {
      issue.set(errorMessage(failure));
    } finally {
      busy.set(false);
    }
  }

  async function openDataPath(path: string) {
    issue.set("");
    try {
      await Mac.openAppDataPath(path);
    } catch (failure) {
      issue.set(errorMessage(failure));
    }
  }

  return {
    app, locations, locationsBusy, tccService, confirmAction,
    issue, result, busy, picking, finding,
    choose, drop, extract, bypass, resign, resetPrivacy, openDataPath,
  };
}

function categoryLabel(category: string) {
  const key = categoryLabels[category];
  return key ? t(key) : category;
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
  return <>
    <PageScroll>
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
            <Row label={t("bundleId")}>
              <Text class="text-sm text-foreground">{selected().bundleId ?? t("unknown")}</Text>
            </Row>
            <Row label={t("minimumSystemVersion")}>
              <Text class="text-sm text-foreground">{selected().minimumSystemVersion ?? t("unknown")}</Text>
            </Row>
            <Row label={t("architecture")}>
              <Text class="text-sm text-foreground">{selected().architectures.join(", ") || t("unknown")}</Text>
            </Row>
            <Row label={t("quarantine")}>
              <Text class="text-sm text-foreground">{t(selected().quarantined ? "present" : "absent")}</Text>
            </Row>
            <Row label={t("hardenedRuntime")}>
              <Text class="text-sm text-foreground">{t(selected().hardenedRuntime ? "on" : "off")}</Text>
            </Row>
            <Row label={t("signature")} detail={selected().signingDetails} last>
              <Text class="text-sm text-foreground">{t(signatureLabels[selected().signature])}</Text>
            </Row>
          </Group>
          <View class="flex-row flex-wrap gap-2">
            <Button label={t("extract")} variant="primary" disabled={props.inspector.busy()} onPress={() => void props.inspector.extract()} />
            <If when={selected().signature === "unsigned"}>
              <Button testID="bypass-signature" label={t("bypassSignature")} disabled={props.inspector.busy() || !selected().quarantined} onPress={() => void props.inspector.bypass()} />
            </If>
            <Button testID="resign-adhoc" label={t("resignAdhoc")} disabled={props.inspector.busy()} onPress={() => props.inspector.confirmAction.set("resign")} />
          </View>
          <Disclosure testID="show-entitlements" label={t("entitlements")}
            summary={t("entitlementsCount", { count: selected().entitlements.length })}>
            <If when={selected().entitlements.length} else={<Note message={t("entitlementsEmpty")} />}>
              <View selectable class="gap-1">
                <Each of={selected().entitlements} key={item => item}>{item =>
                  <Text class="text-xs font-mono text-foreground">{item()}</Text>
                }</Each>
              </View>
            </If>
          </Disclosure>
          <If when={selected().bundleId}>
            <Group title={t("appPrivacy")}>
              <Row label={t("tccService")} last>
                <Choice label={t("tccService")} value={props.inspector.tccService()} placeholder={t("tccAll")}
                  disabled={props.inspector.busy()}
                  items={tccServices.map(item => ({ value: item.value, title: t(item.label) }))}
                  onChange={value => props.inspector.tccService.set(value as TccService)} />
                <Button testID="reset-tcc" label={t("resetPrivacy")} disabled={props.inspector.busy()}
                  onPress={() => props.inspector.confirmAction.set("tcc")} />
              </Row>
            </Group>
            <Group title={t("appRelatedFiles")}>
              <If when={props.inspector.locationsBusy()}>
                <View class="px-3 py-2.5"><Note message={t("loading")} /></View>
              </If>
              <If when={!props.inspector.locationsBusy() && !props.inspector.locations().length}>
                <View class="px-3 py-2.5"><Note message={t("appRelatedEmpty")} /></View>
              </If>
              <If when={!props.inspector.locationsBusy() && props.inspector.locations().length}>
                <Each of={props.inspector.locations()} key={item => item.path}>{(item, index) =>
                  <Row label={categoryLabel(item().category)}
                    detail={`${item().path}\n${[formatBytes(item().bytes), item().complete ? "" : t("partialSize")].filter(Boolean).join(" · ")}`}
                    last={index() === props.inspector.locations().length - 1}>
                    <Button label={t("openFolder")} onPress={() => void props.inspector.openDataPath(item().path)} />
                  </Row>
                }</Each>
              </If>
            </Group>
          </If>
        </>}
      </If>
      <If when={props.inspector.busy() || (props.inspector.finding() && !props.inspector.app())}><Note message={t("loading")} /></If>
      <If when={props.inspector.issue()}><Note message={props.inspector.issue()} error /></If>
      <If when={props.inspector.result()}><Note message={props.inspector.result()} /></If>
      <CommandDetails command={command()} empty={t("dropApp")} />
    </PageScroll>
    <Confirm testID="resign-dialog" title={t("resignTitle")} body={t("resignBody")}
      open={props.inspector.confirmAction() === "resign"} cancel={t("cancel")} confirm={t("resignAdhoc")}
      onCancel={() => props.inspector.confirmAction.set(null)}
      onConfirm={() => {
        props.inspector.confirmAction.set(null);
        void props.inspector.resign();
      }} />
    <Confirm testID="tcc-dialog" title={t("resetPrivacyTitle")}
      body={t("resetPrivacyBody", {
        bundleId: props.inspector.app()?.bundleId ?? "",
        service: t(tccServices.find(item => item.value === props.inspector.tccService())?.label ?? "tccAll"),
      })}
      open={props.inspector.confirmAction() === "tcc"} cancel={t("cancel")} confirm={t("resetPrivacy")}
      onCancel={() => props.inspector.confirmAction.set(null)}
      onConfirm={() => {
        props.inspector.confirmAction.set(null);
        void props.inspector.resetPrivacy();
      }} />
  </>;
}
