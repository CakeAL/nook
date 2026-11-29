import { Scroll, Text, View, type JSX } from "nsh";

export function PageScroll(props: { children: JSX.Element }) {
  return <Scroll class="flex-1 min-h-0" contentClass="px-5 pt-3 pb-5 gap-6">{props.children}</Scroll>;
}

export function Group(props: { title: string; children: JSX.Element; detail?: string }) {
  return (
    <View class="gap-2.5">
      <View class="gap-1 px-0.5">
        <Text class="text-sm font-semibold text-foreground">{props.title}</Text>
        <If when={props.detail}><Text class="text-sm text-muted-foreground">{props.detail}</Text></If>
      </View>
      <View class="min-w-0 overflow-hidden rounded-lg border border-border bg-card">{props.children}</View>
    </View>
  );
}

export function Row(props: { label: string; detail?: string; children?: JSX.Element; last?: boolean }) {
  return (
    <View class={`min-h-11 flex-row items-center justify-between gap-4 px-3 py-1.5 ${props.last ? "" : "border-b border-border"}`}>
      <View class="flex-1 min-w-0 gap-0.5">
        <Text class="text-sm text-foreground">{props.label}</Text>
        <If when={props.detail}>
          <Text class="text-xs text-muted-foreground">{props.detail}</Text>
        </If>
      </View>
      <View class="shrink-0 flex-row items-center gap-2">{props.children}</View>
    </View>
  );
}

export function Note(props: { message: string; error?: boolean }) {
  return <Text class={props.error ? "text-sm text-destructive" : "text-sm text-muted-foreground"}>{props.message}</Text>;
}
