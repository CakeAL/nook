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
  };
  const app = await open("./App.tsx", { width: 800, height: 600, platform: "linux", modules: {
    [native]: {
      "Mac.latestApp": async () => sample,
      "Mac.legacyPreferences": { mode: "system", locale: "en" },
      "Mac.checkUpdate": null,
      "Mac.removeQuarantine": async (path: string) => {
        expect(path).toBe("/Applications/Sample.app");
        return { ...sample, quarantined: false };
      },
    },
  } });
  await app.waitFor("text:Sample.app");
  await app.waitFor("text:arm64, x86_64");
  await app.press("id:bypass-signature");
  await app.waitFor("text:App quarantine removed.");
  await app.waitFor("text:Absent");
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
