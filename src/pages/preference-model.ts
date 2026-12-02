import { announce, signal } from "nsh";
import { t } from "nsh/i18n";
import {
  Mac,
  type ChangeResultEntry,
  type SettingEdit,
  type SettingField,
  type SettingGroup,
} from "nook-native";
import { errorMessage } from "../lib/format";
import { layoutMotion } from "../ui/theme";

export type Value = string | boolean | number | null;
type Fields = Record<string, SettingField>;
interface Draft extends SettingEdit { original: Value }
const numericFields = new Set(["animation", "delay", "bannerTime", "keyRepeat", "initialKeyRepeat"]);
const integerFields = new Set(["bannerTime", "keyRepeat", "initialKeyRepeat"]);

export function createPreferences(group: SettingGroup) {
  const fields = signal<Fields | null>(null);
  const drafts = signal<Record<string, Draft>>({});
  const undoEdits = signal<SettingEdit[]>([]);
  const reading = signal(false);
  const busy = signal(false);
  const readError = signal("");
  const issue = signal("");
  const status = signal<"undone" | "applied" | "applyFailed" | "refreshDone" | null>(null);
  const results = signal<ChangeResultEntry[]>([]);
  const commands = signal("");
  const commandsOpen = signal(false);
  const refreshPending = signal(false);
  const refreshError = signal("");
  let readRevision = 0;
  let commandRevision = 0;

  async function load(afterWrite = false) {
    if (busy() && !afterWrite) return;
    const revision = ++readRevision;
    reading.set(true);
    readError.set("");
    try {
      const data = await Mac.readSettings(group);
      if (revision !== readRevision) return;
      if (!fields()) layoutMotion();
      fields.set(Object.fromEntries(data.map(field => [field.id, field])));
    } catch (error) {
      if (revision === readRevision) readError.set(errorMessage(error));
    } finally {
      if (revision === readRevision) reading.set(false);
    }
  }

  function stage(id: string, value: Value) {
    if (numericFields.has(id) && typeof value === "string" && !value.trim()) value = null;
    const comparable = numericFields.has(id) && typeof value === "string" ? Number(value) : value;
    const current = fields()?.[id];
    if (!current || current.invalid || busy()) return;
    const existing = drafts()[id];
    const next = { ...drafts() };
    if (comparable === current.value && (!existing || existing.expected === current.token)) {
      delete next[id];
    } else {
      next[id] = {
        id,
        value,
        expected: existing ? existing.expected : current.token,
        original: existing ? existing.original : (current.value as Value),
      };
    }
    if (Object.keys(drafts()).length !== Object.keys(next).length) layoutMotion();
    drafts.set(next);
    status.set(null);
    results.set([]);
    issue.set("");
    if (commandsOpen()) void loadCommands();
  }

  function discard() {
    layoutMotion();
    drafts.set({});
    issue.set("");
    status.set(null);
    results.set([]);
    ++commandRevision;
    commands.set("");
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
      else next[draft.id] = { ...draft, expected: current.token, original: current.value as Value };
    }
    drafts.set(next);
    issue.set("");
    results.set([]);
    if (commandsOpen()) void loadCommands();
  }

  function edits(): SettingEdit[] {
    return Object.values(drafts()).map(draft => {
      if (numericFields.has(draft.id)) {
        if (typeof draft.value === "string" && draft.value.trim()) {
          const parsed = Number(draft.value);
          if (integerFields.has(draft.id)) {
            if (!Number.isInteger(parsed) || parsed < 1) throw new Error(t("invalidInteger"));
          } else if (!Number.isFinite(parsed) || parsed < 0) {
            throw new Error(t("invalidEdit"));
          }
        }
        return { id: draft.id, expected: draft.expected, value: draft.value === null ? null : Number(draft.value) };
      }
      return { id: draft.id, expected: draft.expected, value: draft.value };
    });
  }

  async function loadCommands() {
    const revision = ++commandRevision;
    commands.set("");
    if (!Object.keys(drafts()).length) return;
    try {
      const plan = await Mac.previewChanges(group, edits());
      if (revision !== commandRevision) return;
      const lines = plan.entries.map(entry => entry.command);
      if (lines.length && plan.refresh) lines.push(`/usr/bin/killall ${plan.refresh}`);
      commands.set(lines.join(" &&\n"));
    } catch (error) {
      if (revision === commandRevision) issue.set(errorMessage(error));
    }
  }

  function setCommandsOpen(open: boolean) {
    commandsOpen.set(open);
    if (open) void loadCommands();
    else ++commandRevision;
  }

  async function apply(mode: "draft" | "reset" | "undo", resetEdits: SettingEdit[] = []) {
    if (busy() || reading() || !fields()) return;
    issue.set("");
    status.set(null);
    results.set([]);
    try {
      const batch = mode === "undo" ? undoEdits() :
        mode === "reset" ? resetEdits :
        edits();
      if (!batch.length) return;
      busy.set(true);
      ++commandRevision;
      const outcome = await Mac.applyChanges(group, batch, group !== "finder");
      await load(true);
      const completed = new Set(outcome.results.filter(result => result.status === "saved" ||
        result.status === "unchanged" || result.status === "unconfirmed").map(result => result.id));
      const saved = outcome.results.filter(result => result.status === "saved");
      const wrote = saved.length > 0 || outcome.results.some(result => result.status === "unconfirmed");
      if (mode === "draft") {
        drafts.update(previous => Object.fromEntries(Object.entries(previous).filter(([id]) => !completed.has(id))));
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
      const statusKey = complete ? mode === "undo" ? "undone" : "applied" : "applyFailed";
      status.set(statusKey);
      announce(t(statusKey));
      if (commandsOpen()) void loadCommands();
    } catch (error) {
      issue.set(errorMessage(error));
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
      refreshError.set(errorMessage(error));
    } finally {
      busy.set(false);
    }
  }

  return {
    fields, drafts, reading, busy, readError, issue, status, results, commands,
    refreshPending, refreshError, undoEdits, load, stage, discard, conflict, review, setCommandsOpen, apply, refresh,
  };
}

export type Preferences = ReturnType<typeof createPreferences>;
