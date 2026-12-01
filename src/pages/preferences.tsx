import { cleanup, reduceMotion, Text, View, signal } from "nsh";
import { t } from "nsh/i18n";
import { Mac } from "nook-native";
import { Button, Confirm, FieldInput, Segments, Toggle } from "../ui/controls";
import { CommandDetails } from "../ui/command-details";
import { Group, Note, PageScroll, Row } from "../ui/layout";
import { layoutMotion } from "../ui/theme";
import { message, type Edit, type GroupID, type Preferences, type Value } from "./preference-model";

type FieldSpec = {
  id: string;
  kind: "flag" | "choice" | "text" | "number" | "path";
  fallback?: boolean;
  choices?: string[];
  detail?: string;
};
const specs: Record<GroupID, { title: string; fields: FieldSpec[] }[]> = {
  screenshot: [
    { title: "saving", fields: [
      { id: "location", kind: "path" },
      { id: "name", kind: "text" },
      { id: "format", kind: "choice", choices: ["png", "jpg", "bmp", "gif", "pdf", "tiff", "heic"] },
    ] },
    { title: "capture", fields: [
      { id: "shadow", kind: "flag", fallback: false },
      { id: "date", kind: "flag", fallback: true },
      { id: "thumbnail", kind: "flag", fallback: true },
      { id: "cursor", kind: "flag", fallback: false },
      { id: "hdr", kind: "flag", fallback: false, detail: "hdrNote" },
    ] },
  ],
  dock: [
    { title: "behavior", fields: [
      { id: "scroll", kind: "flag", fallback: false },
      { id: "highlight", kind: "flag", fallback: false },
      { id: "sizeLock", kind: "flag", fallback: false },
      { id: "minimize", kind: "choice", choices: ["genie", "scale", "suck"] },
    ] },
    { title: "autoHide", fields: [
      { id: "animation", kind: "number" },
      { id: "delay", kind: "number" },
    ] },
  ],
  finder: [
    { title: "display", fields: [
      { id: "pathBar", kind: "flag", fallback: false },
      { id: "statusBar", kind: "flag", fallback: false },
      { id: "extensions", kind: "flag", fallback: false },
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
  const spec = props.spec;
  const model = props.model;
  const field = () => model.fields()?.[spec.id];
  const draft = () => model.drafts()[spec.id];
  const value = () => draft() ? draft().value : field()?.value ?? null;
  const disabled = () => model.busy() || !field() || field()!.invalid || field()!.available === false;
  const detail = () => {
    const data = field();
    const label = data?.invalid ? t("invalid") :
      model.conflict(spec.id) ? `${t("current")} · ${valueLabel(data?.value ?? null)}. ${t("conflict")}` :
      data?.value === null && !draft() && (spec.kind === "path" || spec.kind === "flag") ? t("default") : "";
    return [label, spec.detail ? t(data?.available === false ? "hdrUnavailable" : spec.detail) : "", chooserError()].filter(Boolean).join(" · ");
  };

  async function choose() {
    if (choosing()) return;
    choosing.set(true);
    chooserError.set("");
    try {
      const path = await Mac.choosePath(true);
      if (path) model.stage(spec.id, path);
    } catch (error) {
      chooserError.set(message(error));
    } finally {
      choosing.set(false);
    }
  }

  function Control() {
    if (spec.kind === "flag") {
      return <Toggle label={t(spec.id)} value={Boolean(value() ?? spec.fallback)}
        disabled={disabled()} testID={`pref-${spec.id}`} onChange={next => model.stage(spec.id, next)} />;
    }
    if (spec.kind === "choice") {
      return <Segments label={t(spec.id)} value={String(value() ?? (spec.id === "format" ? "png" : "genie"))}
        testID={`pref-${spec.id}`}
        disabled={disabled()}
        items={spec.choices!.map(choice => ({ value: choice, title: spec.id === "format" ? choice.toUpperCase() : t(choice) }))}
        onChange={next => model.stage(spec.id, next)} />;
    }
    if (spec.kind === "path") {
      return <Button label={t("choose")} disabled={disabled() || choosing()} onPress={() => void choose()} testID="pref-location" />;
    }
    return <FieldInput label={t(spec.id)} value={String(value() ?? "")} placeholder={t("default")}
      disabled={disabled()} testID={`pref-${spec.id}`}
      onChange={next => model.stage(spec.id, spec.kind === "text" ? next || null : next)} />;
  }

  return <Row label={t(spec.id)}
    detail={[spec.kind === "path" && value() !== null ? String(value()) : "", detail()].filter(Boolean).join(" · ")}
    last={props.last}><Control /></Row>;
}

export function PreferencesPage(props: { group: GroupID; model: Preferences }) {
  const model = props.model;
  cleanup(() => model.setCommandsOpen(false));
  const resetSelection = signal<Edit[] | null>(null);
  const resetPlan = signal<Edit[]>([]);
  const pending = () => Object.keys(model.drafts()).length;
  const conflicts = () => Object.keys(model.drafts()).some(model.conflict);
  const resetIDs = () => specs[props.group].flatMap(section => section.fields.map(field => field.id))
    .filter(id => {
      const field = model.fields()?.[id];
      return field && !field.invalid && field.token !== null;
    });

  return <>
    <PageScroll>
      <If when={model.readError()}>
        <View class="flex-row items-center justify-between gap-4">
          <Note error message={model.readError()} />
          <Button label={t("retry")} onPress={() => void model.load()} />
        </View>
      </If>
      <If when={!model.fields() && model.reading()}><Note message={t("readLoading")} /></If>
      <If when={model.fields()}>
        <Each of={specs[props.group]} key={section => section.title}>{section =>
          <Group title={t(section().title)}>
            <Each of={section().fields} key={field => field.id}>{(spec, index) =>
              <PreferenceRow spec={spec()} model={model} last={index() === section().fields.length - 1} />
            }</Each>
          </Group>
        }</Each>
        <View class="flex-row items-center justify-between gap-2">
          <View class="flex-row items-center gap-2">
            <Button label={t(model.previewOpen() ? "hidePreview" : "preview")} disabled={!pending() || model.busy()}
              onPress={() => model.togglePreview()} testID="preview-changes" />
            <If when={model.undoEdits().length}>
              <Button label={t("undo")} disabled={model.busy() || model.reading() || !!pending()} onPress={() => void model.apply("undo")} />
            </If>
          </View>
          <Button label={t("reset")} variant="plain" disabled={model.busy() || model.reading() || !!pending() || !resetIDs().length}
            onPress={() => {
              const edits = resetIDs().map(id => ({ id, expected: model.fields()![id].token, value: null }));
              resetPlan.set(edits);
              resetSelection.set(edits);
            }} />
        </View>
        <If when={model.previewOpen() ? model.preview() : null}>
          {(preview) => <View ref={node => node?.reveal({ vertical: "start", animated: !reduceMotion() })}>
          <Group title={t("preview")} detail={props.group === "finder" ? t("finderRefreshPreview") : t("refreshPreview", { process: preview().refresh })}>
            <Each of={preview().entries} key={entry => entry.id}>{(entry, index) =>
              <View selectable class={`px-3 py-2 gap-1 ${index() === preview().entries.length - 1 ? "" : "border-b border-border"}`}>
                <View class="flex-row items-center justify-between gap-2">
                  <Text class="text-sm font-medium text-foreground">{t(entry().id)}</Text>
                  <Text class="text-sm text-muted-foreground">{valueLabel(model.drafts()[entry().id]?.original ?? null)} → {valueLabel(entry().value)}</Text>
                </View>
                <Text class="text-xs text-muted-foreground">{entry().domain} / {entry().key}</Text>
                <Text class="text-xs font-mono text-foreground">{entry().command}</Text>
              </View>
            }</Each>
          </Group>
        </View>}
        </If>
        <If when={conflicts()}>
          <View class="items-start gap-2">
            <Note error message={t("conflict")} />
            <Button label={t("review")} disabled={model.busy() || model.reading()} onPress={() => model.review()} />
          </View>
        </If>
        <If when={model.issue()}><Note error message={model.issue()} /></If>
        <If when={model.status()}><Note error={model.status() === "applyFailed"} message={t(model.status())} /></If>
        <If when={model.status() === "applyFailed"}>
          <View class="gap-1">
            <Each of={model.results()} key={result => result.id}>{result =>
              <Note error={["conflict", "failed", "unconfirmed"].includes(result().status)}
                message={`${t(result().id)} · ${t(result().status)}${result().error ? ` · ${result().error}` : ""}`} />
            }</Each>
          </View>
        </If>
        <If when={model.refreshPending()}>
          <View class="items-start gap-2">
            <Note message={t("refreshPending")} />
            <If when={model.refreshError()}><Note error message={model.refreshError()} /></If>
            <Button label={t(model.refreshError() ? "refreshRetry" : "refreshLater")} disabled={model.busy()} onPress={() => void model.refresh()} />
          </View>
        </If>
        <If when={props.group !== "finder"}>
          <CommandDetails onOpenChange={model.setCommandsOpen}
            command={(() => {
              const preview = model.preview();
              if (!preview?.entries.length) return "";
              return [...preview.entries.map(entry => entry.command), `/usr/bin/killall ${preview.refresh}`].join(" &&\n");
            })()}
            empty={pending() ? t("loading") : t("commandNoChanges")} />
        </If>
      </If>
    </PageScroll>
    <If when={pending()}>
      <View class="h-14 px-5 flex-row items-center justify-between gap-3 border-t border-border bg-card">
        <Text class="text-sm text-muted-foreground">{t("pending", { count: pending() })}</Text>
        <View class="flex-row gap-2">
          <Button label={t("discard")} disabled={model.busy()} onPress={() => model.discard()} />
          <Button label={t(model.busy() ? "applying" : "apply")} variant="primary" testID="apply-changes"
            disabled={model.busy() || model.reading() || !!model.readError() || conflicts()} onPress={() => void model.apply("draft")} />
        </View>
      </View>
    </If>
    <Confirm title={t("reset")} body={t("resetBody")} open={resetSelection() !== null} cancel={t("cancel")} confirm={t("reset")}
      onCancel={() => resetSelection.set(null)} onConfirm={() => {
        const edits = resetSelection() ?? [];
        resetSelection.set(null);
        if (edits.length) void model.apply("reset", edits);
        layoutMotion();
      }}>
      <View class="gap-1">
        <Each of={resetPlan()} key={edit => edit.id}>{edit =>
          <Row label={t(edit().id)} last>
            <Toggle label={t(edit().id)} value={resetSelection()?.some(item => item.id === edit().id) ?? false} onChange={value =>
              resetSelection.update(selected => value ? [...(selected ?? []), edit()] : (selected ?? []).filter(item => item.id !== edit().id))} />
          </Row>
        }</Each>
      </View>
    </Confirm>
  </>;
}
