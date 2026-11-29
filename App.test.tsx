import { open, test } from "nsh/test";

test("reads the macOS version through the native module", async () => {
  const app = await open("./App.tsx", { platform: "macos" });
  await app.waitFor("text:/^macOS [0-9]/");
});
