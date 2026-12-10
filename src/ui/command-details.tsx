import { cleanup, Clipboard, effect, signal, Text, View } from "nsh";
import { Button as BaseButton, Collapsible } from "nsh/base";
import { t } from "nsh/i18n";
import { Button, Icon } from "./controls";
import { Note } from "./layout";
import { controlMotion } from "./theme";

export function CommandDetails(props: { command: string; empty?: string; testID?: string; onOpenChange?: (open: boolean) => void }) {
  const open = signal(false);
  const status = signal<"copyFailed" | "commandsCopied" | null>(null);
  let copyRevision = 0;
  effect(() => {
    props.command;
    copyRevision++;
    status.set(null);
  });
  cleanup(() => { copyRevision++; });

  async function copy() {
    const revision = ++copyRevision;
    status.set(null);
    try {
      const result = await Clipboard.writeText(props.command);
      if (revision === copyRevision) status.set(result === "failed" ? "copyFailed" : "commandsCopied");
    } catch {
      if (revision === copyRevision) status.set("copyFailed");
    }
  }

  function toggle() {
    open.set(!open());
    status.set(null);
    props.onOpenChange?.(open());
  }

  return <Collapsible open={open()} reveal content={
    <View class="gap-2 rounded-lg border border-border bg-muted p-3">
      <If when={props.command} else={<Note message={props.empty || t("commandNoChanges")} />}>
        <View selectable><Text class="text-xs font-mono text-foreground">{props.command}</Text></View>
        <View class="flex-row items-center gap-2">
          <Button label={t("copyCommands")} onPress={() => void copy()} />
          <If when={status()}>{value => <Note message={t(value())} error={value() === "copyFailed"} />}</If>
        </View>
      </If>
    </View>
  }>
    <View class="items-start">
      <BaseButton testID={props.testID ?? "show-commands"}
        class={`min-h-8 py-1 flex-row items-center gap-1 rounded-md px-2 hover:bg-muted active:opacity-80 focus-visible:ring-2 focus-visible:ring-ring ${controlMotion}`}
        accessibilityLabel={t("showCommands")} onPress={toggle}>
        <View class={`motion-safe:transition-transform motion-safe:duration-120 ${open() ? "rotate-180" : ""}`}>
          <Icon name="chevron" />
        </View>
        <Text class="text-sm font-medium text-foreground">{t("showCommands")}</Text>
      </BaseButton>
    </View>
  </Collapsible>;
}
