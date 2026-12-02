import { cleanup, Text, View, signal } from "nsh";
import { t, type TranslationKey } from "nsh/i18n";
import { Mac, type SettingEdit, type SettingGroup } from "nook-native";
import { errorMessage } from "../lib/format";
import { Button, Confirm, FieldInput, Segments, Toggle } from "../ui/controls";
import { CommandDetails } from "../ui/command-details";
import { Group, Note, PageScroll, Row } from "../ui/layout";
import { layoutMotion } from "../ui/theme";
import { type Preferences, type Value } from "./preference-model";

type FieldSpec = {
  id: TranslationKey;
  kind: "flag" | "choice" | "text" | "number" | "path";
  fallback?: boolean;
  choices?: string[];
  defaultChoice?: string;
  choiceLabels?: Partial<Record<string, TranslationKey>>;
  detail?: TranslationKey;
  unavailableDetail?: TranslationKey;
};
const specs: Record<SettingGroup, { title: TranslationKey; fields: FieldSpec[] }[]> = {
  screenshot: [
    { title: "saving", fields: [
      { id: "location", kind: "path" },
      { id: "name", kind: "text" },
      { id: "format", kind: "choice", defaultChoice: "png", choices: ["png", "jpg", "bmp", "gif", "pdf", "tiff", "heic"] },
    ] },
    { title: "capture", fields: [
      { id: "shadow", kind: "flag", fallback: false },
      { id: "date", kind: "flag", fallback: true },
      { id: "thumbnail", kind: "flag", fallback: true },
      { id: "cursor", kind: "flag", fallback: false },
      { id: "hdr", kind: "flag", fallback: false, detail: "hdrNote", unavailableDetail: "hdrUnavailable" },
    ] },
  ],
  dock: [
    { title: "behavior", fields: [
      { id: "scroll", kind: "flag", fallback: false },
      { id: "highlight", kind: "flag", fallback: false },
      { id: "sizeLock", kind: "flag", fallback: false },
      { id: "staticOnly", kind: "flag", fallback: false, detail: "staticOnlyNote" },
      { id: "dimHidden", kind: "flag", fallback: false },
      { id: "noBouncing", kind: "flag", fallback: false },
      { id: "minimize", kind: "choice", defaultChoice: "genie", choices: ["genie", "scale", "suck"],
        choiceLabels: { genie: "genie", scale: "scale", suck: "suck" } },
    ] },
    { title: "autoHide", fields: [
      { id: "animation", kind: "number" },
      { id: "delay", kind: "number", detail: "dockDelayNote" },
    ] },
  ],
  finder: [
    { title: "display", fields: [
      { id: "pathBar", kind: "flag", fallback: false },
      { id: "fullPathInTitle", kind: "flag", fallback: false },
      { id: "statusBar", kind: "flag", fallback: false },
      { id: "extensions", kind: "flag", fallback: false },
      { id: "hiddenFiles", kind: "flag", fallback: false },
      { id: "showDesktopIcons", kind: "flag", fallback: true },
      {
        id: "searchScope",
        kind: "choice",
        defaultChoice: "SCev",
        choices: ["SCcf", "SCsp", "SCev"],
        choiceLabels: { SCcf: "searchCurrentFolder", SCsp: "searchPreviousScope", SCev: "searchThisMac" },
      },
    ] },
    { title: "behavior", fields: [
      { id: "quitFinder", kind: "flag", fallback: false },
      { id: "preventNetworkStores", kind: "flag", fallback: false, detail: "networkStoresNote" },
      { id: "preventUsbStores", kind: "flag", fallback: false },
    ] },
  ],
  desktop: [
    { title: "windows", fields: [
      { id: "tiledWindowMargins", kind: "flag", fallback: true, detail: "tiledWindowMarginsNote", unavailableDetail: "macos15Unavailable" },
      { id: "inputIndicator", kind: "flag", fallback: true, detail: "inputIndicatorNote" },
      { id: "windowAnimations", kind: "flag", fallback: true, detail: "windowAnimationsNote" },
    ] },
    { title: "notifications", fields: [
      { id: "bannerTime", kind: "number", detail: "bannerTimeNote" },
    ] },
  ],
  keyboard: [
    { title: "typing", fields: [
      { id: "pressAndHold", kind: "flag", fallback: true, detail: "pressAndHoldNote" },
      { id: "keyRepeat", kind: "number", detail: "keyRepeatNote" },
      { id: "initialKeyRepeat", kind: "number", detail: "initialKeyRepeatNote" },
    ] },
    { title: "panels", fields: [
      { id: "savePanelExpanded", kind: "flag", fallback: false },
      { id: "printPanelExpanded", kind: "flag", fallback: false },
      { id: "saveToCloud", kind: "flag", fallback: true, detail: "saveToCloudNote" },
    ] },
    { title: "crashReporting", fields: [
      {
        id: "crashDialog",
        kind: "choice",
        defaultChoice: "basic",
        choices: ["none", "basic", "developer"],
        choiceLabels: { none: "crashNone", basic: "crashBasic", developer: "crashDeveloper" },
      },
    ] },
  ],
};

function valueLabel(value: Value) {
  if (value === null) return t("default");
  if (typeof value === "boolean") return t(value ? "on" : "off");
  return String(value);
}

function PreferenceRow(props: { spec: FieldSpec; model: Preferences; last: boolean }) {
  const chooserError = signal("");
  const choosing = signal(false);
  const field = () => props.model.fields()?.[props.spec.id];
  const draft = () => props.model.drafts()[props.spec.id];
  const value = () => draft() ? draft().value : field()?.value ?? null;
  const disabled = () => props.model.busy() || !field() || field()!.invalid || !field()!.available;
  const detail = () => {
    const data = field();
    const label = data?.invalid ? t("invalid") :
      props.model.conflict(props.spec.id) ? `${t("current")} · ${valueLabel(data?.value as Value ?? null)}. ${t("conflict")}` :
      data?.value === null && !draft() && (props.spec.kind === "path" || props.spec.kind === "flag") ? t("default") : "";
    const note = data?.available === false
      ? t(props.spec.unavailableDetail ?? "hdrUnavailable")
      : props.spec.detail ? t(props.spec.detail) : "";
    return [label, note, chooserError()].filter(Boolean).join(" · ");
  };

  async function choose() {
    if (choosing()) return;
    choosing.set(true);
    chooserError.set("");
    try {
      const path = await Mac.choosePath(true);
      if (path) props.model.stage(props.spec.id, path);
    } catch (error) {
      chooserError.set(errorMessage(error));
    } finally {
      choosing.set(false);
    }
  }

  function Control() {
    if (props.spec.kind === "flag") {
      return <Toggle label={t(props.spec.id)} value={Boolean(value() ?? props.spec.fallback)}
        disabled={disabled()} testID={`pref-${props.spec.id}`} onChange={next => props.model.stage(props.spec.id, next)} />;
    }
    if (props.spec.kind === "choice") {
      return <Segments label={t(props.spec.id)} value={String(value() ?? props.spec.defaultChoice ?? props.spec.choices![0])}
        testID={`pref-${props.spec.id}`}
        disabled={disabled()}
        items={props.spec.choices!.map(choice => {
          const label = props.spec.choiceLabels?.[choice];
          return { value: choice, title: label ? t(label) : choice.toUpperCase() };
        })}
        onChange={next => props.model.stage(props.spec.id, next)} />;
    }
    if (props.spec.kind === "path") {
      return <Button label={t("choose")} disabled={disabled() || choosing()} onPress={() => void choose()} testID="pref-location" />;
    }
    return <FieldInput label={t(props.spec.id)} value={String(value() ?? "")} placeholder={t("default")}
      disabled={disabled()} testID={`pref-${props.spec.id}`}
      onChange={next => props.model.stage(props.spec.id, props.spec.kind === "text" ? next || null : next)} />;
  }

  return <Row label={t(props.spec.id)}
    detail={[props.spec.kind === "path" && value() !== null ? String(value()) : "", detail()].filter(Boolean).join(" · ")}
    last={props.last}><Control /></Row>;
}

export function PreferencesPage(props: { group: SettingGroup; model: Preferences }) {
  cleanup(() => props.model.setCommandsOpen(false));
  const resetSelection = signal<SettingEdit[] | null>(null);
  const resetPlan = signal<SettingEdit[]>([]);
  const pending = () => Object.keys(props.model.drafts()).length;
  const conflicts = () => Object.keys(props.model.drafts()).some(props.model.conflict);
  const fields = () => specs[props.group].flatMap(section => section.fields);
  const fieldLabel = (id: string) => {
    const field = fields().find(field => field.id === id);
    return field ? t(field.id) : id;
  };
  const resetIDs = () => fields().map(field => field.id)
    .filter(id => {
      const field = props.model.fields()?.[id];
      return field && !field.invalid && field.token != null;
    });

  return <>
    <PageScroll>
      <If when={props.model.readError()}>
        <View class="flex-row items-center justify-between gap-4">
          <Note error message={props.model.readError()} />
          <Button label={t("retry")} onPress={() => void props.model.load()} />
        </View>
      </If>
      <If when={!props.model.fields() && props.model.reading()}><Note message={t("readLoading")} /></If>
      <If when={props.model.fields()}>
        <Each of={specs[props.group]} key={section => section.title}>{section =>
          <Group title={t(section().title)}>
            <Each of={section().fields} key={field => field.id}>{(spec, index) =>
              <PreferenceRow spec={spec()} model={props.model} last={index() === section().fields.length - 1} />
            }</Each>
          </Group>
        }</Each>
        <View class="flex-row items-center justify-between gap-2">
          <View class="flex-row items-center gap-2">
            <If when={props.model.undoEdits().length}>
              <Button label={t("undo")} disabled={props.model.busy() || props.model.reading() || !!pending()} onPress={() => void props.model.apply("undo")} />
            </If>
          </View>
          <Button testID="reset-settings" label={t("reset")} variant="plain" disabled={props.model.busy() || props.model.reading() || !!pending() || !resetIDs().length}
            onPress={() => {
              const edits = resetIDs().map(id => ({ id, expected: props.model.fields()![id].token ?? null, value: null }));
              resetPlan.set(edits);
              resetSelection.set(edits);
            }} />
        </View>
        <If when={conflicts()}>
          <View class="items-start gap-2">
            <Note error message={t("conflict")} />
            <Button label={t("review")} disabled={props.model.busy() || props.model.reading()} onPress={() => props.model.review()} />
          </View>
        </If>
        <If when={props.model.issue()}><Note error message={props.model.issue()} /></If>
        <If when={props.model.status()}>{status => <Note error={status() === "applyFailed"} message={t(status())} />}</If>
        <If when={props.model.status() === "applyFailed"}>
          <View class="gap-1">
            <Each of={props.model.results()} key={result => result.id}>{result =>
              <Note error={["conflict", "failed", "unconfirmed"].includes(result().status)}
                message={`${fieldLabel(result().id)} · ${t(result().status)}${result().error ? ` · ${result().error}` : ""}`} />
            }</Each>
          </View>
        </If>
        <If when={props.model.refreshPending()}>
          <View class="items-start gap-2">
            <Note message={t("refreshPending")} />
            <If when={props.model.refreshError()}><Note error message={props.model.refreshError()} /></If>
            <Button label={t(props.model.refreshError() ? "refreshRetry" : "refreshLater")} disabled={props.model.busy()} onPress={() => void props.model.refresh()} />
          </View>
        </If>
        <CommandDetails onOpenChange={props.model.setCommandsOpen}
          command={props.model.commands()} empty={pending() && !props.model.issue() ? t("loading") : t("commandNoChanges")} />
      </If>
    </PageScroll>
    <If when={pending()}>
      <View class="min-h-14 py-2 px-5 flex-row items-center justify-between gap-3 border-t border-border bg-card">
        <Text class="text-sm text-muted-foreground">{t("pending", { count: pending() })}</Text>
        <View class="flex-row gap-2">
          <Button label={t("discard")} disabled={props.model.busy()} onPress={() => props.model.discard()} />
          <Button label={t(props.model.busy() ? "applying" : "apply")} variant="primary" testID="apply-changes"
            disabled={props.model.busy() || props.model.reading() || !!props.model.readError() || conflicts()} onPress={() => void props.model.apply("draft")} />
        </View>
      </View>
    </If>
    <Confirm testID="reset-dialog" title={t("reset")} body={t("resetBody")} open={resetSelection() !== null} cancel={t("cancel")} confirm={t("reset")}
      onCancel={() => resetSelection.set(null)} onConfirm={() => {
        const edits = resetSelection() ?? [];
        resetSelection.set(null);
        if (edits.length) void props.model.apply("reset", edits);
        layoutMotion();
      }}>
      <View class="gap-1">
        <Each of={resetPlan()} key={edit => edit.id}>{edit =>
          <Row label={fieldLabel(edit().id)} last>
            <Toggle label={fieldLabel(edit().id)} value={resetSelection()?.some(item => item.id === edit().id) ?? false} onChange={value =>
              resetSelection.update(selected => value ? [...(selected ?? []), edit()] : (selected ?? []).filter(item => item.id !== edit().id))} />
          </Row>
        }</Each>
      </View>
    </Confirm>
  </>;
}
