import { effect, LayoutAnimation, nativeComponent, platform, reduceMotion, setTheme, type NativeComponentRef } from "nsh";

export const controlMotion = "motion-safe:transition-colors motion-safe:duration-120";
export const pressMotion = "motion-safe:transition-all motion-safe:duration-120 active:scale-[0.97] motion-reduce:active:scale-100";
export const popupMotion = "motion-safe:transition-all motion-safe:duration-120";
export const popupEnterExit = "opacity-0 scale-95";
export const layoutMotion = () => {
  if (!reduceMotion()) LayoutAnimation.configureNext(LayoutAnimation.create(160, "easeInEaseOut", "opacity"));
};

type RGB = [number, number, number];
type SystemAccent = { light: RGB; dark: RGB };
const AppearanceObserver = nativeComponent<{}, { change: SystemAccent }>("nook.systemAppearance", {
  props: [],
  events: ["change"],
});

const AppKitToolbar = nativeComponent<{}, { measure: { center: number } }>("nook.toolbar", {
  props: [],
  events: ["measure"],
});

export function WindowToolbar(props: { onMeasure: (center: number) => void }) {
  if (platform.os !== "macos") return null;
  return <AppKitToolbar class="absolute size-0 pointer-events-none" onMeasure={({ center }) => props.onMeasure(center)} />;
}

function mix(color: RGB, end: number, weight: number) {
  return color.map(channel => Math.round(channel * (1 - weight) + end * weight));
}

function hex(color: number[]) {
  return "#" + color.map(value => value.toString(16).padStart(2, "0")).join("");
}

function accentTokens(color: RGB, dark: boolean) {
  const [r, g, b] = color.map(channel => {
    const srgb = channel / 255;
    return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
  });
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const foreground = dark ? 255 : 0;
  return {
    primary: hex(color),
    "primary-foreground": luminance > 0.179 ? "#000000" : "#ffffff",
    accent: hex(mix(color, 255 - foreground, dark ? 0.74 : 0.87)),
    "accent-foreground": hex(mix(color, foreground, dark ? 0.65 : 0.6)),
    ring: hex(mix(color, foreground, dark ? 0.28 : 0.35)),
  };
}

export function SystemAccentTheme(props: { focus: number }) {
  if (platform.os !== "macos") return null;

  let previous = "";
  let observer: NativeComponentRef | undefined;
  effect(() => {
    props.focus;
    observer?.command("read", null);
  });
  return <AppearanceObserver class="absolute size-0 pointer-events-none"
    ref={node => {
      observer = node;
      node?.command("read", null);
    }}
    onChange={({ light, dark }) => {
      const key = `${light.join(",")}/${dark.join(",")}`;
      if (key === previous) return;
      setTheme({ cssVars: { light: accentTokens(light, false), dark: accentTokens(dark, true) } });
      previous = key;
    }} />;
}
