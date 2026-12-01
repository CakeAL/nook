import { announce, signal } from "nsh";
import { t } from "nsh/i18n";
import { Mac } from "nook-native";
import { layoutMotion } from "../ui/theme";

export type GroupID = "screenshot" | "dock" | "finder";
export type Value = string | boolean | number | null;
export interface Field { value: Value; token: string | null; invalid: boolean; available?: boolean }
type Fields = Record<string, Field>;
export interface Edit { id: string; value: Value; expected: string | null; restoreToken?: string }
interface Draft extends Edit { original: Value }
interface Entry { id: string; domain: string; key: string; value: Value; command: string }
interface Preview { entries: Entry[]; refresh: string | null }
type ResultStatus = "saved" | "conflict" | "failed" | "unconfirmed" | "unchanged";
interface ResultEntry { id: string; status: ResultStatus; error?: string; after?: string | null }
interface Outcome { results: ResultEntry[]; refreshError: string | null }

export function message(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

export function createPreferences(group: GroupID) {
  const fields = signal<Fields | null>(null);
  const drafts = signal<Record<string, Draft>>({});
  const undoEdits = signal<Edit[]>([]);
  const reading = signal(false);
  const busy = signal(false);
  const readError = signal("");
  const issue = signal("");
  const status = signal("");
  const results = signal<ResultEntry[]>([]);
  const preview = signal<Preview | null>(null);
  const previewOpen = signal(false);
  const commandsOpen = signal(false);
  const refreshPending = signal(false);
  const refreshError = signal("");
  let readRevision = 0;
  let previewRevision = 0;

  async function load(afterWrite = false) {
    if (busy() && !afterWrite) return;
    const revision = ++readRevision;
    reading.set(true);
    readError.set("");
    try {
      const data = await Mac.readSettings(group) as Fields;
      if (revision !== readRevision) return;
      if (!fields()) layoutMotion();
      fields.set(data);
    } catch (error) {
      if (revision === readRevision) readError.set(message(error));
    } finally {
      if (revision === readRevision) reading.set(false);
    }
  }

  function stage(id: string, value: Value) {
    if ((id === "animation" || id === "delay") && typeof value === "string" && !value.trim()) value = null;
    const comparable = (id === "animation" || id === "delay") && typeof value === "string" ? Number(value) : value;
    const current = fields()?.[id];
    if (!current || current.invalid || busy()) return;
    const existing = drafts()[id];
    const next = { ...drafts() };
    if (comparable === current.value && (!existing || existing.expected === current.token)) {
      delete next[id];
    } else {
      next[id] = { id, value, expected: existing ? existing.expected : current.token, original: existing ? existing.original : current.value };
    }
    if (Object.keys(drafts()).length !== Object.keys(next).length) layoutMotion();
    drafts.set(next);
    status.set("");
    results.set([]);
    issue.set("");
    if (previewOpen() || commandsOpen()) void showPreview();
  }

  function discard() {
    layoutMotion();
    drafts.set({});
    previewOpen.set(false);
    issue.set("");
    status.set("");
    results.set([]);
    ++previewRevision;
    preview.set(null);
  }

  function conflict(id: string) {
    const draft = drafts()[id];
    return Boolean(draft && fields()?.[id]?.token !== draft.expected);
  }

  function review() {
    const next = { ...drafts() };
    for (const draft of Object.values(next)) {
      const current = fields()?.[draft.id];
      if (!current || current.invalid) continue;
      if (current.value === draft.value) delete next[draft.id];
      else next[draft.id] = { ...draft, expected: current.token, original: current.value };
    }
    drafts.set(next);
    issue.set("");
    results.set([]);
    if (previewOpen() || commandsOpen()) void showPreview();
  }

  function edits() {
    return Object.values(drafts()).map(draft => {
      if (draft.id === "animation" || draft.id === "delay") {
        if (typeof draft.value === "string" && draft.value.trim() &&
            (!Number.isFinite(Number(draft.value)) || Number(draft.value) < 0)) {
          throw new Error(t("invalidEdit"));
        }
        return { ...draft, value: draft.value === null ? null : Number(draft.value) };
      }
      return draft;
    });
  }

  async function showPreview() {
    const revision = ++previewRevision;
    preview.set(null);
    issue.set("");
    try {
      const data = await Mac.previewChanges(group, edits()) as Preview;
      if (revision === previewRevision) {
        layoutMotion();
        preview.set(data);
      }
    } catch (error) {
      if (revision === previewRevision) issue.set(message(error));
    }
  }

  function togglePreview() {
    layoutMotion();
    previewOpen.set(!previewOpen());
    if (previewOpen() || commandsOpen()) void showPreview();
    else if (!commandsOpen()) ++previewRevision;
  }

  function setCommandsOpen(open: boolean) {
    commandsOpen.set(open);
    if (open && !previewOpen()) void showPreview();
  }

  async function apply(mode: "draft" | "reset" | "undo", resetEdits: Edit[] = []) {
    if (busy() || reading() || !fields()) return;
    issue.set("");
    status.set("");
    results.set([]);
    try {
      const batch = mode === "undo" ? undoEdits() :
        mode === "reset" ? resetEdits :
        edits();
      if (!batch.length) return;
      busy.set(true);
      ++previewRevision;
      const outcome = await Mac.applyChanges(group, batch, group !== "finder") as Outcome;
      await load(true);
      const completed = new Set(outcome.results.filter(result => result.status === "saved" ||
        result.status === "unchanged" || result.status === "unconfirmed").map(result => result.id));
      const saved = outcome.results.filter(result => result.status === "saved");
      const wrote = saved.length > 0 || outcome.results.some(result => result.status === "unconfirmed");
      if (mode === "draft") {
        drafts.update(previous => Object.fromEntries(Object.entries(previous).filter(([id]) => !completed.has(id))));
        if (!Object.keys(drafts()).length) previewOpen.set(false);
      }
      if (mode === "undo") {
        undoEdits.update(previous => previous.filter(edit => !completed.has(edit.id)));
      } else if (wrote) {
        undoEdits.set(saved.map(result => ({
          id: result.id, value: null, expected: result.after ?? null,
          restoreToken: batch.find(edit => edit.id === result.id)?.expected ?? undefined,
        })));
      }
      if (wrote) {
        refreshError.set(outcome.refreshError ?? "");
        refreshPending.set(group === "finder" || !!outcome.refreshError);
      }
      results.set(outcome.results);
      const complete = outcome.results.every(result => result.status === "saved" || result.status === "unchanged");
      status.set(complete ? mode === "undo" ? "undone" : "applied" : "applyFailed");
      announce(t(status()));
      if (previewOpen() || commandsOpen()) void showPreview();
    } catch (error) {
      issue.set(message(error));
    } finally {
      busy.set(false);
    }
  }

  async function refresh() {
    if (busy()) return;
    busy.set(true);
    try {
      await Mac.refreshSettings(group);
      refreshPending.set(false);
      refreshError.set("");
      status.set("refreshDone");
      announce(t("refreshDone"));
    } catch (error) {
      refreshError.set(message(error));
    } finally {
      busy.set(false);
    }
  }

  return {
    fields, drafts, reading, busy, readError, issue, status, results, preview, previewOpen,
    refreshPending, refreshError, undoEdits, load, stage, discard, conflict, review, togglePreview, setCommandsOpen, apply, refresh,
  };
}

export type Preferences = ReturnType<typeof createPreferences>;
