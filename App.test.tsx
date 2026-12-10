import { expect, open, test } from "nsh/test";

const native = "nook-native";

test("shows commands and applies a screenshot draft without writing user preferences", async () => {
  const fields = ["location", "name", "format", "shadow", "date", "thumbnail", "cursor", "hdr"]
    .map(id => ({ id, value: null as boolean | null, token: null as string | null, invalid: false, available: true }));
  let applied = false;
  const app = await open("./App.tsx", { width: 800, height: 600, platform: "linux", modules: {
    [native]: {
      "Mac.latestApp": null,
      "Mac.legacyPreferences": { mode: "system", locale: "en" },
      "Mac.checkUpdate": null,
      "Mac.readSettings": async () => fields,
      "Mac.previewChanges": async (_group: string, edits: unknown) => {
        expect(edits).toEqual([{ id: "cursor", value: true, expected: null }]);
        return { entries: [{ id: "cursor", domain: "com.apple.screencapture", key: "showsCursor", value: true, command: "/usr/bin/defaults write com.apple.screencapture showsCursor -bool true" }], refresh: "SystemUIServer" };
      },
      "Mac.applyChanges": async (group: string, _edits: unknown, refresh: boolean) => {
        expect(group).toBe("screenshot");
        expect(refresh).toBe(true);
        const cursor = fields.find(field => field.id === "cursor")!;
        cursor.value = true;
        cursor.token = "cursor-true";
        applied = true;
        return { results: [{ id: "cursor", status: "saved", after: "cursor-true", error: null }], refreshError: null };
      },
    },
  } });
  await app.waitFor("id:select-app");
  await app.press("id:nav-screenshot");
  await app.waitFor("id:pref-cursor");
  await app.press("id:pref-cursor");
  await app.waitFor("id:apply-changes");
  await app.press("id:nav-dock");
  await app.press("id:nav-screenshot");
  expect(app.shows("id:preview-changes")).toBe(false);
  await app.press("id:show-commands");
  await app.waitUntil(() => app.texts().some(text => text.includes("killall SystemUIServer")));
  expect(applied).toBe(false);
  await app.press("id:apply-changes");
  await app.waitFor("text:Changes saved.");
  expect(applied).toBe(true);
});

test("closing the last macOS window quits the app", async () => {
  const app = await open("./App.tsx", { width: 800, height: 600, platform: "macos", modules: {
    [native]: {
      "Mac.latestApp": null,
      "Mac.legacyPreferences": { mode: "system", locale: "en" },
      "Mac.checkUpdate": null,
    },
  } });
  await app.waitFor("id:select-app");
  expect(app.quit()).toBe(false);
  await app.window("main").pressClose();
  expect(app.quit()).toBe(true);
});

test("app inspector shows details and removes quarantine for unsigned apps", async () => {
  const sample = {
    path: "/Applications/Sample.app",
    name: "Sample.app",
    architectures: ["arm64", "x86_64"],
    quarantined: true,
    signature: "unsigned",
    signingDetails: "Sample.app: code object is not signed at all",
    bundleId: "com.example.sample",
    minimumSystemVersion: "14.0",
    hardenedRuntime: false,
    entitlements: ["com.apple.security.network.client"],
  };
  let resigned = false;
  let resetArgs: [string, string] | null = null;
  const app = await open("./App.tsx", { width: 800, height: 600, platform: "linux", modules: {
    [native]: {
      "Mac.latestApp": async () => sample,
      "Mac.legacyPreferences": { mode: "system", locale: "en" },
      "Mac.checkUpdate": null,
      "Mac.appDataLocations": async () => [{
        category: "applicationSupport",
        path: "/Users/tester/Library/Application Support/com.example.sample",
        bytes: 4096,
        complete: true,
      }],
      "Mac.removeQuarantine": async (path: string) => {
        expect(path).toBe("/Applications/Sample.app");
        return { ...sample, quarantined: false };
      },
      "Mac.resignAdhoc": async (path: string) => {
        expect(path).toBe("/Applications/Sample.app");
        resigned = true;
        return { ...sample, quarantined: false, signature: "adHoc" };
      },
      "Mac.resetAppPrivacy": async (bundleId: string, service: string) => {
        resetArgs = [bundleId, service];
      },
    },
  } });
  await app.waitFor("text:Sample.app");
  await app.waitFor("text:com.example.sample");
  await app.waitFor("text:arm64, x86_64");
  await app.waitUntil(() => app.texts().some(text => text.includes("4.0 KiB")));
  await app.press("id:show-entitlements");
  await app.waitFor("text:com.apple.security.network.client");
  await app.press("id:bypass-signature");
  await app.waitFor("text:App quarantine removed.");
  await app.waitFor("text:Absent");
  await app.press("id:resign-adhoc");
  await app.waitFor("id:resign-dialog");
  await app.press("id:resign-dialog-confirm");
  await app.waitFor("text:App re-signed with an ad-hoc signature.");
  expect(resigned).toBe(true);
  await app.press("id:reset-tcc");
  await app.waitFor("id:tcc-dialog");
  await app.press("id:tcc-dialog-confirm");
  await app.waitFor("text:Privacy permissions reset.");
  expect(resetArgs).toEqual(["com.example.sample", "all"]);
});

test("keyboard preferences support mirror panel keys and integer edits", async () => {
  const fields = ["pressAndHold", "keyRepeat", "initialKeyRepeat", "savePanelExpanded", "printPanelExpanded", "saveToCloud", "crashDialog"]
    .map(id => ({ id, value: null as boolean | number | null, token: null as string | null, invalid: false, available: true }));
  let applied = false;
  const app = await open("./App.tsx", { width: 800, height: 600, platform: "linux", modules: {
    [native]: {
      "Mac.latestApp": null,
      "Mac.legacyPreferences": { mode: "system", locale: "en" },
      "Mac.checkUpdate": null,
      "Mac.readSettings": async () => fields,
      "Mac.previewChanges": async (_group: string, edits: unknown) => {
        expect(edits).toEqual([{ id: "savePanelExpanded", value: true, expected: null }]);
        return {
          entries: [{
            id: "savePanelExpanded",
            domain: "NSGlobalDomain",
            key: "NSNavPanelExpandedStateForSaveMode",
            value: true,
            command: "/usr/bin/defaults write NSGlobalDomain NSNavPanelExpandedStateForSaveMode -bool true && /usr/bin/defaults write NSGlobalDomain NSNavPanelExpandedStateForSaveMode2 -bool true",
          }],
          refresh: null,
        };
      },
      "Mac.applyChanges": async (group: string) => {
        expect(group).toBe("keyboard");
        applied = true;
        return { results: [{ id: "savePanelExpanded", status: "saved", after: "true", error: null }], refreshError: null };
      },
    },
  } });
  await app.waitFor("id:nav-keyboard");
  await app.press("id:nav-keyboard");
  await app.waitFor("id:pref-savePanelExpanded");
  await app.press("id:pref-savePanelExpanded");
  await app.waitFor("id:apply-changes");
  await app.press("id:show-commands");
  await app.waitUntil(() => app.texts().some(text => text.includes("NSNavPanelExpandedStateForSaveMode2")));
  await app.press("id:apply-changes");
  await app.waitFor("text:Changes saved.");
  expect(applied).toBe(true);
});

test("startup options surface authorization cancellation without corrupting state", async () => {
  const app = await open("./App.tsx", { width: 800, height: 600, platform: "linux", modules: {
    [native]: {
      "Mac.latestApp": null,
      "Mac.legacyPreferences": { mode: "system", locale: "en" },
      "Mac.checkUpdate": null,
      "Mac.readBootOptions": async () => ({ autoSupported: true, auto: null, mute: 0 }),
      "Mac.applyBootOption": async () => {
        throw new Error("Authorization cancelled");
      },
    },
  } });
  await app.waitFor("id:nav-boot");
  await app.press("id:nav-boot");
  await app.waitFor("id:boot-sound");
  await app.press("id:boot-sound");
  await app.waitFor("text:Authorization cancelled");
});

test("system info and macOS built-in sensors render typed data", async () => {
  const app = await open("./App.tsx", { width: 800, height: 600, platform: "macos", modules: {
    [native]: {
      "Mac.latestApp": null,
      "Mac.legacyPreferences": { mode: "system", locale: "en" },
      "Mac.checkUpdate": null,
      "Mac.systemInfo": async () => ({
        hostName: "NookMac",
        userName: "tester",
        cpuModel: "Apple M1 Pro",
        numberOfCpus: 10,
        systemName: "macOS",
        kernelVersion: "25.0.0",
        osVersion: "27.3",
        totalMemory: 16 * 1024 ** 3,
        totalSwap: 0,
        sipStatus: "enabled.",
        timeSinceBoot: "1 d, 2 hr, 3 min, 4 sec",
        diskInfos: [{
          name: "Macintosh HD",
          fileSystem: "apfs",
          diskType: "SSD",
          mountPoint: "/",
          removable: false,
          totalSpace: 500 * 1024 ** 3,
          availableSpace: 250 * 1024 ** 3,
        }],
        batteryInfo: {
          currentCapacity: 88,
          appleRawCurrentCapacity: 4400,
          designCapacity: 5000,
          appleRawMaxCapacity: 4900,
          nominalChargeCapacity: 4900,
        },
      }),
      "Mac.sensorSnapshot": async () => ({
        lidDegrees: 112,
        acceleration: { x: 0.012, y: -0.005, z: -0.998 },
        gyroscope: { x: 0.1, y: 0.2, z: -0.3 },
        ambientLux: 345.6,
      }),
    },
  } });
  await app.waitFor("id:nav-system");
  await app.press("id:nav-system");
  await app.waitFor("text:Apple M1 Pro");
  await app.waitFor("text:88%");
  await app.press("id:nav-sensors");
  await app.waitFor("text:112°");
  await app.waitFor("text:345.6 lx");
});

test("folders and appearance are separate navigation pages", async () => {
  const app = await open("./App.tsx", { width: 800, height: 600, platform: "linux", modules: {
    [native]: {
      "Mac.latestApp": null,
      "Mac.legacyPreferences": { mode: "system", locale: "en" },
      "Mac.checkUpdate": null,
      "Mac.folderInfo": async (id: string) => ({
        path: `/tmp/${id}`,
        bytes: 2048,
        complete: true,
      }),
      "Mac.accentColor": async () => ({
        number: -2,
        hardware: false,
        command: "/usr/bin/defaults write -g AppleAccentColor -int -2",
      }),
      "Mac.scrollEdgePreferences": async () => null,
    },
  } });
  await app.waitFor("id:nav-folders");
  await app.press("id:nav-folders");
  await app.waitFor("text:Wallpapers");
  expect(app.shows("id:accent-system--2")).toBe(false);
  await app.press("id:nav-appearance");
  await app.waitFor("id:accent-system--2");
  await app.waitFor("text:Requires macOS 27 or later.");
  expect(app.shows("text:Wallpapers")).toBe(false);
});

test("appearance saves the picture choices for Preview, other apps and Global", async () => {
  type Preferences = import("nook-native").ScrollEdgePreferences;
  type Style = import("nook-native").ScrollEdgeStyle;
  const inherited: Preferences = { background: "default", effect: "default" };
  const softer: Preferences = { background: "disabled", effect: "enabled" };
  const transparent: Preferences = { background: "enabled", effect: "disabled" };
  const standard: Preferences = { background: "enabled", effect: "enabled" };
  const legacy: Preferences = { background: "default", effect: "enabled" };
  const styles = { softer, transparent, standard };
  const writes: unknown[][] = [];
  const preferences = new Map<string | null, Preferences>([["com.apple.mail", legacy]]);
  const app = await open("./App.tsx", { width: 800, height: 600, platform: "macos", modules: {
    [native]: {
      "Mac.legacyPreferences": { mode: "system", locale: "en" },
      "Mac.checkUpdate": null,
      "Mac.accentColor": { number: -2, hardware: false, command: "" },
      "Mac.scrollEdgePreferences": () => preferences.get(null) ?? inherited,
      "Mac.choosePath": "/System/Applications/Mail.app",
      "Mac.scrollEdgeApp": (path: string) => {
        const preview = path === "/System/Applications/Preview.app";
        const bundleId = preview ? "com.apple.Preview" : "com.apple.mail";
        return { name: preview ? "Preview" : "Mail", bundleId, preferences: preferences.get(bundleId) ?? inherited };
      },
      "Mac.setScrollEdgeStyle": (bundleId: string | null, expected: Preferences, style: Style | null) => {
        writes.push([bundleId, expected, style]);
        const confirmed = style ? styles[style] : inherited;
        preferences.set(bundleId, confirmed);
        return confirmed;
      },
    },
  } });
  await app.press("id:nav-appearance");
  await app.waitFor("text:Preview");
  await app.waitFor("text:Following global setting · Standard");
  await app.press("id:scroll-edge-transparent");
  await app.waitFor("text:Changes saved.");
  expect(app.accessibility("id:scroll-edge-transparent")?.checked).toBe("true");
  await app.press("id:scroll-edge-commands");
  await app.press("label:Copy commands");
  expect(app.clipboard()).toBe(
    "/usr/bin/defaults write com.apple.Preview MPV8 -bool true\n" +
    "/usr/bin/defaults write com.apple.Preview NSScrollPocketEnabled -bool false",
  );
  await app.press("id:scroll-edge-commands");

  await app.press("label:Apply to");
  await app.press("text:Global");
  await app.press("id:scroll-edge-softer");
  await app.waitFor("text:Changes saved.");

  await app.press("label:Apply to");
  await app.press("text:Choose another app…");
  await app.waitFor("text:Mail");
  expect(app.accessibility("id:scroll-edge-softer")?.checked).toBe("true");
  await app.press("id:scroll-edge-standard");
  await app.waitFor("text:Changes saved.");
  await app.press("label:Follow global setting");
  await app.waitFor("text:Following global setting · Softer");

  await app.press("label:Apply to");
  await app.press("text:Preview");
  expect(app.accessibility("id:scroll-edge-transparent")?.checked).toBe("true");
  await app.press("label:Apply to");
  await app.press("text:Global");
  await app.press("label:Restore system default");
  await app.waitFor("text:Changes saved.");
  expect(app.accessibility("id:scroll-edge-standard")?.checked).toBe("true");
  await app.press("id:scroll-edge-commands");
  await app.press("label:Copy commands");
  expect(app.clipboard()).toBe(
    "/usr/bin/defaults delete -g MPV8\n/usr/bin/defaults delete -g NSScrollPocketEnabled",
  );
  expect(writes).toEqual([
    ["com.apple.Preview", inherited, "transparent"],
    [null, inherited, "softer"],
    ["com.apple.mail", legacy, "standard"],
    ["com.apple.mail", standard, null],
    [null, softer, null],
  ]);
});

test("keyboard cleaning remembers the duration and supports permission retry and early unlock", async () => {
  let seconds = 0;
  let inputMonitoring = false;
  let accessibility = false;
  const choices: number[] = [];
  const app = await open("./App.tsx", { width: 800, height: 600, platform: "macos", modules: {
    [native]: {
      "Mac.latestApp": null,
      "Mac.legacyPreferences": { mode: "system", locale: "en" },
      "Mac.checkUpdate": null,
      "Mac.cleaningRemaining": () => seconds,
      "Mac.startCleaning": (duration: number) => {
        choices.push(duration);
        if (!inputMonitoring) return { remainingSeconds: 0, issue: "permission" };
        if (!accessibility) return { remainingSeconds: 0, issue: "accessibility" };
        seconds = duration;
        return { remainingSeconds: seconds, issue: null };
      },
      "Mac.openCleaningPermissions": (openAccessibility: boolean) => {
        if (openAccessibility) accessibility = true;
        else inputMonitoring = true;
      },
      "Mac.stopCleaning": () => { seconds = 0; },
    },
  } });
  await app.press("id:nav-cleaning");
  await app.waitFor("text:Unlocked");
  await app.press("id:cleaning-toggle");
  await app.waitFor("id:cleaning-permission");
  expect(choices).toEqual([60]);
  await app.press("id:cleaning-permission");
  await app.press("id:cleaning-toggle");
  await app.waitFor("role:button[Open Accessibility permissions…]");
  await app.press("id:cleaning-permission");
  await app.press("id:cleaning-duration-120");
  await app.press("id:nav-apps");
  await app.press("id:nav-cleaning");
  await app.waitFor("text:Unlocked");
  await app.press("id:cleaning-toggle");
  await app.waitFor("text:Unlocks in 120 s");
  expect(choices).toEqual([60, 60, 120]);
  await app.press("id:cleaning-toggle");
  await app.waitFor("text:Unlocked");
  expect(seconds).toBe(0);
});
