import { LayoutAnimation, reduceMotion, setTheme } from "nsh";

export const controlMotion = "motion-safe:transition-colors motion-safe:duration-120";
export const layoutMotion = () => {
  if (!reduceMotion()) LayoutAnimation.configureNext(LayoutAnimation.create(160, "easeInEaseOut", "opacity"));
};

export function installTheme() {
  setTheme({
    cssVars: {
      light: {
        "background": "#f8f9fc",
        "card": "#ffffff",
        "popover": "#ffffff",
        "sidebar": "#edf0f6",
        "foreground": "#192238",
        "muted-foreground": "#525e74",
        "muted": "#e2e7f0",
        "border": "#d9dfea",
        "input": "#c9d2df",
        "primary": "#254eaf",
        "primary-foreground": "#ffffff",
        "accent": "#dce6fb",
        "accent-foreground": "#20438c",
        "ring": "#315ec2",
        "destructive": "#a72635",
      },
      dark: {
        "background": "#171b25",
        "card": "#202633",
        "popover": "#242a37",
        "sidebar": "#1d2330",
        "foreground": "#edf1fb",
        "muted-foreground": "#a5b1c8",
        "muted": "#39465d",
        "border": "#364155",
        "input": "#546178",
        "primary": "#a9c3ff",
        "primary-foreground": "#15264c",
        "accent": "#2c3d61",
        "accent-foreground": "#c6d8ff",
        "ring": "#aac3ff",
        "destructive": "#ff9ca7",
      },
    },
  });
}
