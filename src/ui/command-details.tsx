import { Clipboard, signal, Text, View } from "nsh";
import { Button as BaseButton, Collapsible } from "nsh/base";
import { t } from "nsh/i18n";
import { Button, Icon } from "./controls";
import { Note } from "./layout";

export function CommandDetails(props: { command: string; empty?: string; onOpenChange?: (open: boolean) => void }) {
  const open = signal(false);
  const status = signal("");
  async function copy() {
    status.set("");
    try {
      status.set(await Clipboard.writeText(props.command) === "failed" ? "copyFailed" : "commandsCopied");
    } catch {
      status.set("copyFailed");
    }
  }

  return <Collapsible open={open()} reveal content={
    <View class="gap-2 rounded-lg border border-border bg-muted p-3">
      <If when={props.command} else={<Note message={props.empty || t("commandNoChanges")} />}>
        <View selectable><Text class="text-xs font-mono text-foreground">{props.command}</Text></View>
        <View class="flex-row items-center gap-2">
          <Button label={t("copyCommands")} onPress={() => void copy()} />
          <If when={status()}><Note message={t(status())} error={status() === "copyFailed"} /></If>
        </View>
      </If>
    </View>
  }>
    <View class="items-start">
      <BaseButton testID="show-commands" class="h-8 flex-row items-center gap-1 rounded-md px-2 hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
        accessibilityState={{ expanded: open() }} onPress={() => {
          open.set(!open());
          status.set("");
          props.onOpenChange?.(open());
        }}>
        <Icon name="chevron" />
        <Text class="text-sm font-medium text-foreground">{t("showCommands")}</Text>
      </BaseButton>
    </View>
  </Collapsible>;
}
