import { Image, Text, View, cleanup, nativeComponent, platform, reduceMotion, signal, token, type ImageAsset, type JSX, type NativeComponentRef } from "nsh";
import { Button as BaseButton, Collapsible, Dialog, Input, Progress, Radio, RadioGroup, Select, Switch, type SelectItem } from "nsh/base";
import { t } from "nsh/i18n";
import screenshot from "../../assets/icons/screenshot.svg";
import dock from "../../assets/icons/dock.svg";
import finder from "../../assets/icons/finder.svg";
import desktop from "../../assets/icons/desktop.svg";
import keyboard from "../../assets/icons/keyboard.svg";
import appearance from "../../assets/icons/appearance.svg";
import boot from "../../assets/icons/boot.svg";
import privacy from "../../assets/icons/privacy.svg";
import apps from "../../assets/icons/apps.svg";
import folders from "../../assets/icons/folders.svg";
import cleaning from "../../assets/icons/cleaning.svg";
import sensors from "../../assets/icons/sensors.svg";
import system from "../../assets/icons/system.svg";
import settings from "../../assets/icons/settings.svg";
import chevron from "../../assets/icons/chevron.svg";
import check from "../../assets/icons/check.svg";
import { controlMotion, popupEnterExit, popupMotion, pressMotion } from "./theme";

const icons = { screenshot, dock, finder, desktop, keyboard, appearance, boot, privacy, apps, folders, sensors, cleaning, system, settings, chevron, check };
export type IconName = keyof typeof icons;

export function Icon(props: { name: IconName; active?: boolean; tone?: "default" | "active" | "contrast"; size?: number }) {
  const color = () => {
    if (props.tone === "contrast") return token("primary-foreground");
    if (props.tone === "active" || props.active) return token("accent-foreground");
    return token("muted-foreground");
  };
  const dimension = () => props.size ?? 16;
  return <Image src={icons[props.name]} style={{
    width: dimension(), height: dimension(),
    tintColor: color(),
  }} />;
}

const focus = "focus-visible:ring-2 focus-visible:ring-ring";
const button = "rounded-md min-h-8 py-1.5 px-3 flex-row items-center justify-center gap-2 disabled:opacity-50 active:opacity-85";
const secondary = "border border-input bg-card hover:bg-muted";
const primary = "border border-primary bg-primary hover:opacity-90";

export function Button(props: {
  label: string; onPress: () => void; variant?: "primary" | "plain"; disabled?: boolean;
  testID?: string;
}) {
  return (
    <BaseButton class={`${button} ${focus} ${pressMotion} ${props.variant === "primary" ? primary : props.variant === "plain" ? "hover:bg-muted" : secondary}`}
      accessibilityLabel={props.label}
      testID={props.testID} disabled={props.disabled} onPress={() => props.onPress()}>
      <Text class="shrink-0 text-sm font-medium" style={{ color: token(props.variant === "primary" ? "primary-foreground" : "foreground") }}>
        {props.label}
      </Text>
    </BaseButton>
  );
}

export function UsageBar(props: { value: number; label: string; description: string }) {
  return <Progress class="flex-row items-center gap-3" value={props.value} accessibilityLabel={props.label}
    trackClass="flex-1 h-1.5 overflow-hidden rounded-full bg-muted"
    indicatorClass="h-full rounded-full bg-primary">
    <Text class="shrink-0 text-xs tabular-nums text-muted-foreground">{props.description}</Text>
  </Progress>;
}

export function NavigationButton(props: { label: string; icon: IconName; selected: boolean; changed?: boolean; onPress: () => void }) {
  return (
    <BaseButton class={`min-h-9 py-1.5 px-2.5 flex-row items-center gap-2 rounded-md active:opacity-80 ${focus} ${controlMotion} ${props.selected ? "bg-accent" : "hover:bg-muted"}`}
      selected={props.selected} accessibilityLabel={props.changed ? `${props.label}, ${t("draftExists")}` : props.label} testID={`nav-${props.icon}`} onPress={() => props.onPress()}>
      <Icon name={props.icon} active={props.selected} />
      <Text class={props.selected ? "flex-1 text-sm font-semibold text-accent-foreground" : "flex-1 text-sm font-medium text-foreground"}>{props.label}</Text>
      <If when={props.changed}><View class="size-1.5 rounded-full bg-primary" /></If>
    </BaseButton>
  );
}

const MacSwitch = nativeComponent<
  { checked: boolean; enabled: boolean; label: string },
  { toggle: { checked: boolean } }
>("nook.switch", {
  props: ["checked", "enabled", "label"],
  events: ["toggle"],
});

export function Toggle(props: { label: string; value: boolean; disabled?: boolean; onChange: (value: boolean) => void | Promise<void>; testID?: string }) {
  if (platform.os === "macos") {
    let control: NativeComponentRef | undefined;
    cleanup(() => { control = undefined; });

    async function change(checked: boolean) {
      try {
        await props.onChange(checked);
      } finally {
        // AppKit has already toggled the control. Restore the controlled value
        // when a caller rejects the change, including cancelled authorization.
        control?.command("syncState", props.value);
      }
    }

    return <MacSwitch ref={node => { control = node; }} class={`shrink-0 rounded-full ${focus}`}
      label={props.label} checked={props.value} enabled={!props.disabled} disabled={props.disabled}
      focusable={!props.disabled} captureKeys={["space", "enter"]} testID={props.testID}
      onKeyDown={({ key, defaultPrevented, repeat }) => {
        if (defaultPrevented && !repeat && (key === " " || key === "Enter")) void change(!props.value);
      }}
      onToggle={({ checked }) => void change(checked)} />;
  }

  return <Switch class={`rounded-full ${focus} disabled:opacity-50`}
    trackClass={`w-9 rounded-full bg-muted p-0.5 border border-input checked:bg-primary checked:border-primary ${controlMotion}`}
    thumbClass="size-4 rounded-full bg-card checked:bg-primary-foreground checked:translate-x-4 motion-safe:transition-transform motion-safe:duration-120"
    accessibilityLabel={props.label} checked={props.value} disabled={props.disabled} testID={props.testID}
    onChange={({ checked }) => void props.onChange(checked)} />;
}

export function FieldInput(props: { label: string; value: string; placeholder?: string; disabled?: boolean; onChange: (value: string) => void; testID?: string }) {
  return <Input class={`min-h-8 py-1 w-48 rounded-md border border-input bg-card px-2 text-sm text-foreground ${focus} disabled:opacity-50`}
    style={{ placeholderColor: token("muted-foreground") }}
    accessibilityLabel={props.label} value={props.value} placeholder={props.placeholder}
    readonly={props.disabled} focusable={!props.disabled} autoCorrect={false} autoCapitalize="none" testID={props.testID}
    onChange={({ value }) => props.onChange(value)} />;
}

export function Segments(props: {
  label: string; value: string; items: { value: string; title: string }[]; disabled?: boolean;
  onChange: (value: string) => void; testID: string;
}) {
  return <RadioGroup class="flex-row flex-wrap gap-0.5 p-0.5 rounded-lg bg-muted border border-border"
    accessibilityLabel={props.label}>
    <Each of={props.items} key={item => item.value}>{item =>
      <Radio class={`min-h-7 py-1 shrink-0 flex-row items-center justify-center px-2.5 rounded-md border border-transparent checked:bg-card checked:border-input checked:shadow-sm hover:bg-card/60 disabled:opacity-50 ${focus} ${controlMotion}`}
        checked={props.value === item().value} disabled={props.disabled} accessibilityLabel={item().title}
        testID={`${props.testID}-${item().value}`} onChange={() => props.onChange(item().value)}>
        <Text class="shrink-0 text-sm font-medium" style={{ color: token(props.value === item().value ? "foreground" : "muted-foreground") }}>
          {item().title}
        </Text>
      </Radio>
    }</Each>
  </RadioGroup>;
}

export function Choice(props: {
  label: string; value: string | null; placeholder: string; items: SelectItem[]; size?: "default" | "wide";
  disabled?: boolean; onChange: (value: string) => void;
}) {
  return <Select accessibilityLabel={props.label} value={props.value} items={props.items} placeholder={props.placeholder} disabled={props.disabled}
    cover={false} align="end"
    popupClass={`min-w-44 p-1 bg-popover rounded-lg border border-border shadow-md ${popupMotion}`}
    popupStartingClass={popupEnterExit}
    popupEndingClass={popupEnterExit}
    itemClass="rounded px-2 py-1.5 text-sm text-foreground focus:bg-accent selected:bg-accent disabled:opacity-50"
    onChange={({ value }) => { if (value !== null) props.onChange(value); }}
    trigger={<View class={`${button} ${secondary} ${focus} ${controlMotion} ${props.size === "wide" ? "min-w-48" : "min-w-32"} justify-between`}>
      <Text class="text-sm text-foreground">{props.items.find(item => item.value === props.value)?.title ?? props.value ?? props.placeholder}</Text>
      <Icon name="chevron" />
    </View>} />;
}

export function ImageChoices<Value extends string>(props: {
  label: string;
  items: readonly { value: Value; title: string; image: ImageAsset }[];
  value: Value | null;
  disabled?: boolean;
  testID: string;
  onChange: (value: Value) => void;
}) {
  return <RadioGroup class="gap-2" axis="vertical" accessibilityLabel={props.label}>
    <Each of={props.items} key={item => item.value}>{item => {
      const checked = () => props.value === item().value;
      return <Radio class={`gap-1.5 rounded-lg border-2 border-border p-1.5 hover:bg-muted checked:border-primary checked:bg-accent disabled:opacity-60 ${focus} ${pressMotion}`}
        checked={checked()} disabled={props.disabled} accessibilityLabel={item().title}
        testID={`${props.testID}-${item().value}`} onChange={() => props.onChange(item().value)}>
        <Image class="w-full rounded-md" src={item().image} fadeDuration={0}
          style={{ aspectRatio: item().image.size.width / item().image.size.height, objectFit: "contain" }} />
        <View class="min-h-5 flex-row items-center justify-between gap-2 px-1">
          <Text class="text-sm font-medium text-foreground">{item().title}</Text>
          <If when={checked()}><Icon name="check" tone="active" /></If>
        </View>
      </Radio>;
    }}</Each>
  </RadioGroup>;
}

export interface SwatchItem {
  id: number;
  label: string;
  color: string;
  backgroundImage?: string;
}

export function SwatchGroup(props: {
  label: string;
  items: readonly SwatchItem[];
  selectedId: number | null;
  disabled?: boolean;
  testIDPrefix: string;
  onSelect: (id: number) => void;
}) {
  return <RadioGroup class="flex-row flex-wrap gap-2" accessibilityLabel={props.label}>
    <Each of={props.items} key={item => item.id}>{item => {
      const checked = () => props.selectedId === item().id;
      return <Radio class={`size-11 shrink-0 items-center justify-center rounded-xl border-2 border-transparent checked:border-ring hover:bg-muted active:scale-[0.95] motion-reduce:active:scale-100 disabled:opacity-70 ${focus} ${controlMotion}`}
        checked={checked()} disabled={props.disabled} accessibilityLabel={item().label}
        tooltip={<Text class="text-xs text-popover-foreground">{item().label}</Text>}
        testID={`${props.testIDPrefix}-${item().id}`}
        onChange={() => props.onSelect(item().id)}>
        <View class="size-9 items-center justify-center rounded-lg border border-border"
          style={{ backgroundColor: item().color, backgroundImage: item().backgroundImage }}>
          <If when={checked()}>
            <View class="size-5 items-center justify-center rounded-full bg-primary shadow-sm">
              <Icon name="check" tone="contrast" size={12} />
            </View>
          </If>
        </View>
      </Radio>;
    }}</Each>
  </RadioGroup>;
}

export function Confirm(props: {
  title: string; body: string; open: boolean; cancel: string; confirm: string; children?: JSX.Element;
  onCancel: () => void; onConfirm: () => void; testID?: string;
}) {
  return (
    <Dialog open={props.open} testID={props.testID} role="alertdialog" accessibilityLabel={props.title} accessibilityDescription={props.body}
      animation={reduceMotion() ? "none" : "fade"} onOpenChange={({ open }) => { if (!open) props.onCancel(); }}
      class="m-auto w-96 max-w-[90%] rounded-xl border border-border bg-popover p-5 gap-4 shadow-lg"
      backdropClass="bg-foreground/25">
      <Text class="text-lg font-semibold text-foreground">{props.title}</Text>
      <Text class="text-sm text-muted-foreground">{props.body}</Text>
      {props.children}
      <View class="flex-row justify-end gap-2">
        <Button label={props.cancel} onPress={() => props.onCancel()} />
        <Button label={props.confirm} variant="primary"
          testID={props.testID ? `${props.testID}-confirm` : undefined}
          onPress={() => props.onConfirm()} />
      </View>
    </Dialog>
  );
}

export function Disclosure(props: {
  label: string;
  summary?: string;
  children: JSX.Element;
  testID?: string;
}) {
  const open = signal(false);
  return <Collapsible open={open()} reveal content={
    <View class="gap-2 rounded-lg border border-border bg-muted p-3">{props.children}</View>
  }>
    <View class="items-start">
      <BaseButton testID={props.testID}
        class={`min-h-8 py-1 flex-row items-center gap-1.5 rounded-md px-2 hover:bg-muted active:opacity-80 focus-visible:ring-2 focus-visible:ring-ring ${controlMotion}`}
        accessibilityLabel={props.label} onPress={() => open.set(!open())}>
        <View class={`motion-safe:transition-transform motion-safe:duration-120 ${open() ? "rotate-180" : ""}`}>
          <Icon name="chevron" />
        </View>
        <Text class="text-sm font-medium text-foreground">{props.label}</Text>
        <If when={props.summary}>
          <Text class="text-xs text-muted-foreground">{props.summary}</Text>
        </If>
      </BaseButton>
    </View>
  </Collapsible>;
}
