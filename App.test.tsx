import { expect, open, test } from "nsh/test";

const native = "nook-native";

test("shows commands and applies a screenshot draft without writing user preferences", async () => {
  const fields: Record<string, { value: boolean | null; token: string | null; invalid: boolean }> = Object.fromEntries(
    ["location", "name", "format", "shadow", "date", "thumbnail", "cursor", "hdr"]
      .map(id => [id, { value: null, token: null, invalid: false }]),
  );
  let applied = false;
  const app = await open("./App.tsx", { width: 800, height: 600, platform: "linux", modules: {
    [native]: {
      "Mac.latestApp": null,
      "Mac.legacyPreferences": ["system", "en"],
      "Mac.checkUpdate": null,
      "Mac.readSettings": async () => fields,
      "Mac.previewChanges": async (_group: string, edits: unknown) => {
        expect(edits).toEqual([{ id: "cursor", value: true, expected: null, original: null }]);
        return { entries: [{ id: "cursor", domain: "com.apple.screencapture", key: "showsCursor", value: true, command: "/usr/bin/defaults write com.apple.screencapture showsCursor -bool true" }], refresh: "SystemUIServer" };
      },
      "Mac.applyChanges": async (group: string, _edits: unknown, refresh: boolean) => {
        expect(group).toBe("screenshot");
        expect(refresh).toBe(true);
        fields.cursor = { value: true, token: "cursor-true", invalid: false };
        applied = true;
        return { results: [{ id: "cursor", status: "saved", after: "cursor-true" }], refreshError: null };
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
      "Mac.legacyPreferences": ["system", "en"],
      "Mac.checkUpdate": null,
    },
  } });
  await app.waitFor("id:select-app");
  expect(app.quit()).toBe(false);
  await app.window("main").pressClose();
  expect(app.quit()).toBe(true);
});
