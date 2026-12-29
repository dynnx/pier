import "./_localstorage-stub.ts";
import assert from "node:assert/strict";
import test from "node:test";

// As beta.rs leaves it: said before any module of the page looks.
const asked: string[] = [];
const events = new EventTarget();
Object.defineProperty(globalThis, "window", {
  configurable: true,
  value: Object.assign(events, {
    __PIER_BETA__: true,
    __TAURI_INTERNALS__: {
      metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
      transformCallback: () => 1,
      invoke: async (name: string, args: unknown) => {
        asked.push(name);
        return args;
      },
    },
    location: { port: "", hostname: "tauri.localhost", protocol: "http:", href: "" },
    localStorage: globalThis.localStorage,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
  }),
});

test("its addresses for phones and streams are its own, other Piers keep theirs", async () => {
  const { remoteUiUrl, remoteWsUrl } = await import("../src/lib/remote/protocol.ts");
  const { handoffUrl } = await import("../src/lib/tv-handoff/handoff-code.ts");
  const { bundledServerPort } = await import("../src/lib/stremio-server.ts");
  assert.equal(remoteUiUrl("192.168.1.5", null), "http://192.168.1.5:11472/remote");
  assert.match(handoffUrl("192.168.1.5", "ABCD"), /^http:\/\/192\.168\.1\.5:11472\//);
  assert.equal(remoteWsUrl("192.168.1.9"), "ws://192.168.1.9:11471/api/remote");
  assert.equal(bundledServerPort(), 11480);
});

test("it never looks for an update", async () => {
  const { inAppUpdatesSupported } = await import("../src/lib/updater/in-app-updates.ts");
  const { checkForUpdate, startUpdateWatcher } = await import("../src/lib/updater/use-update.ts");
  assert.equal(await inAppUpdatesSupported(), false);
  asked.length = 0;
  startUpdateWatcher();
  await checkForUpdate(true);
  assert.deepEqual(asked, []);
});

test("its window is called Pier Beta when no music plays", async () => {
  const { setMusicWindowTitle } = await import("../src/lib/music/window-title.ts");
  const { APP_NAME } = await import("../src/lib/pier-beta.ts");
  assert.equal(APP_NAME, "Pier Beta");
  asked.length = 0;
  setMusicWindowTitle(null, null);
  await Promise.resolve();
  assert.deepEqual(asked, ["plugin:window|set_title"]);
});
