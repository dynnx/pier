import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { JSDOM } from "jsdom";

const KEY = "abcdefghjkmnpqrstuvwxyz234";
const NEXT = "zyxwvutsrqpnmkjhgfedcba987";
const HASH = "c".repeat(40);
const dom = new JSDOM("<!doctype html><main id='root'></main>", {
  url: "http://localhost:1420/",
  pretendToBeVisual: true,
});
let key = KEY;
let refuses = false;
Object.assign(dom.window, {
  __TAURI_INTERNALS__: {
    metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
    invoke: async (command: string) => {
      if (command === "cast_server_status")
        return {
          bundled: true,
          running: true,
          ready: true,
          port: 11470,
          key,
          last_error: null,
          restart_count: 0,
        };
      if (command === "cast_server_new_address") {
        if (refuses) throw new Error("no");
        key = NEXT;
        return null;
      }
      return command === "lan_ip" ? "192.168.1.20" : null;
    },
    transformCallback: () => 0,
  },
});
const copied: string[] = [];
const define = (name: string, value: unknown) =>
  Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
for (const name of [
  "window",
  "document",
  "HTMLElement",
  "Element",
  "Node",
  "MutationObserver",
  "localStorage",
  "Event",
  "CustomEvent",
  "getComputedStyle",
  "requestAnimationFrame",
  "cancelAnimationFrame",
])
  define(name, name === "window" ? dom.window : (dom.window as never)[name]);
Object.defineProperty(dom.window.navigator, "clipboard", {
  value: { writeText: async (text: string) => void copied.push(text) },
});
define("navigator", dom.window.navigator);
define("IS_REACT_ACT_ENVIRONMENT", true);
let answer: (url: string, init?: RequestInit) => Promise<Response> = async () => new Response("{}");
define("fetch", (url: string, init?: RequestInit) => answer(String(url), init));

const { act, createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const server = await import("../src/lib/stremio-server.ts");
const { torrentHashInUrl } = await import("../src/lib/torrent/stremio-stream.ts");
const { localEngineStreamRef } = await import("../src/lib/torrent/local-engine.ts");
const { scrubText } = await import("../src/lib/diagnostics/scrub.ts");
const { settingsWithoutServerKey, withoutServerKey } = await import("../src/lib/server-key.ts");

const settle = () => act(async () => void (await new Promise((done) => setTimeout(done, 30))));
async function show(section: unknown, props = {}) {
  const root = createRoot(document.getElementById("root")!);
  await act(async () => root.render(createElement(section as never, props)));
  await settle();
  return root;
}
const page = () => document.body.textContent ?? "";
const press = async (name: string, last = false) => {
  const all = [...document.querySelectorAll("button")].filter(
    (b) => b.textContent?.trim() === name,
  );
  const button = last ? all.at(-1) : all[0];
  assert.ok(button, `no button "${name}"`);
  await act(async () => button.click());
  await settle();
};
beforeEach(() => {
  key = KEY;
  refuses = false;
  copied.length = 0;
  localStorage.clear();
});

test("the server's own address has the key, and links under it count as Pier's own torrents", async () => {
  await server.getCastServerStatus();
  assert.equal(server.bundledServerUrl(), `http://127.0.0.1:11470/${KEY}`);
  const asked: string[] = [];
  answer = async (url) => (asked.push(url), new Response("{}"));
  assert.equal(await server.probeStremioServer(true), true);
  const engine = `http://127.0.0.1:50123/${KEY}/stream/${HASH}/2`;
  assert.equal(server.isLocalEngineUrl(engine), true);
  assert.deepEqual(localEngineStreamRef(engine), { infoHash: HASH, fileIdx: 2 });
  assert.equal(torrentHashInUrl(engine), HASH);
  assert.equal(torrentHashInUrl(`http://127.0.0.1:11470/${KEY}/${HASH}/0`), HASH);
  assert.equal(
    server.engineBaseFor(`http://127.0.0.1:11470/${KEY}/${HASH}/0`),
    `http://127.0.0.1:11470/${KEY}`,
  );
  // Without a key, as before.
  assert.equal(server.isLocalEngineUrl(`http://127.0.0.1:50123/stream/${HASH}/2`), true);
});

test("the key stays out of diagnostics and out of a backup's settings", () => {
  for (const host of ["127.0.0.1:11470", "localhost:50123", "192.168.1.20:11470"])
    for (const tail of ["", "/settings", `/stream/${HASH}/0`])
      assert.ok(!scrubText(`failed http://${host}/${KEY}${tail} here`).includes(KEY), host + tail);
  assert.match(scrubText("at http://localhost:1420/src/app.tsx:10:4"), /src\/app\.tsx:10:4/);
  assert.equal(withoutServerKey(`http://192.168.1.20:11470/${KEY}`), "http://192.168.1.20:11470");
  assert.equal(withoutServerKey("http://192.168.1.50:11470"), "http://192.168.1.50:11470");
  const kept = settingsWithoutServerKey(
    JSON.stringify({ remoteStreamServerUrl: `http://192.168.1.20:11470/${KEY}`, uiLanguage: "de" }),
  );
  assert.deepEqual(JSON.parse(kept), { uiLanguage: "de" });
  const own = JSON.stringify({ remoteStreamServerUrl: "http://192.168.1.50:11470" });
  assert.equal(settingsWithoutServerKey(own), own);
});

test("a backup has no address with a key, a safety copy that stays here does", async () => {
  const { applyBackup, buildBackup, parseBackup } = await import("../src/lib/backup.ts");
  const address = `http://192.168.1.20:11470/${KEY}`;
  const blob = JSON.stringify({ remoteStreamServerUrl: address, uiLanguage: "de" });
  for (const name of ["harbor.settings", "harbor.settings.shared"])
    localStorage.setItem(name, blob);
  const text = JSON.stringify(await buildBackup());
  assert.ok(!text.includes(KEY));
  assert.ok(text.includes("uiLanguage"));
  // Put back here, this device keeps the address it has.
  const file = parseBackup(text);
  assert.ok(file.ok);
  await applyBackup(file.backup);
  assert.equal(server.remoteStreamServerUrl(), address);
});

for (const [name, address] of [
  ["as shown", `http://192.168.1.20:11470/${KEY}`],
  ["typed on a phone", `Http://192.168.1.20:11470/${KEY.toUpperCase()}`],
])
  test(`no list in a backup holds the key of an address ${name}`, async () => {
    const { buildBackup, buildCopyBeforeUpdate } = await import("../src/lib/backup.ts");
    const { enqueueDownload } = await import("../src/lib/download/downloads-store.ts");
    const holds = (text: string) => text.toLowerCase().includes(KEY);
    localStorage.setItem("harbor.settings", JSON.stringify({ remoteStreamServerUrl: address }));
    const meta = { id: "tt1", name: "Film", type: "movie" } as never;
    await enqueueDownload({ meta, url: `${address}/${HASH}/0` });
    // Another site's own path only looks like a key.
    const other = `https://files.example/${NEXT}/film.mkv`;
    await enqueueDownload({
      meta: { id: "tt2", name: "Other", type: "movie" } as never,
      url: other,
    });
    await settle();
    const stored = localStorage.getItem("harbor.downloads.v1") ?? "";
    assert.ok(holds(stored), "the download keeps its address here");
    for (const parts of [undefined, ["other"]]) {
      const text = JSON.stringify(await buildBackup(parts as never));
      assert.ok(!holds(text), "the key is in the backup");
    }
    const all = (await buildBackup()).data["harbor.downloads.v1"];
    assert.ok(all.includes(`:11470/${HASH}/0`) && all.includes(other), all);
    // The copy before an update stays here and goes back as it was.
    assert.ok(holds((await buildCopyBeforeUpdate()).data["harbor.downloads.v1"]));
    // Without the setting the link itself still tells.
    localStorage.removeItem("harbor.settings");
    assert.ok(!holds(JSON.stringify(await buildBackup())));
    assert.ok(!holds(withoutServerKey(address)));
    assert.ok(!holds(scrubText(`at http://localhost:1420/x?u=${encodeURIComponent(address)}`)));
  });

test("the settings page shows and copies the whole address, and makes a new one after a question", async () => {
  const { ServerAddressSection } =
    await import("../src/views/settings/player-panel/server-address-section.tsx");
  const root = await show(ServerAddressSection);
  assert.ok(page().includes(`http://192.168.1.20:11470/${KEY}`), page());
  assert.ok(page().includes("Devices you added before this update need this new address."));
  await press("Copy", true);
  assert.deepEqual(copied, [`http://192.168.1.20:11470/${KEY}`]);
  await press("Make new address");
  assert.ok(page().includes("Make a new address?"));
  assert.equal(key, KEY, "nothing changes before the yes");
  await press("Cancel");
  assert.equal(key, KEY);
  refuses = true;
  await press("Make new address");
  await press("Make new address", true);
  assert.ok(page().includes("Couldn't make a new address. Try again."));
  refuses = false;
  await press("Make new address");
  await press("Make new address", true);
  assert.ok(page().includes(`http://192.168.1.20:11470/${NEXT}`));
  assert.ok(!page().includes(KEY));
  assert.ok(!page().includes("Couldn't make"));
  await act(async () => root.unmount());
});

test("an old address says so, one that nothing answers at doesn't", async () => {
  const { SettingsProvider } = await import("../src/lib/settings.tsx");
  const { RemoteServerSection } =
    await import("../src/views/settings/player-panel/remote-server-section.tsx");
  const old = "This address is old or not complete.";
  for (const [there, says] of [
    [true, true],
    [false, false],
  ]) {
    localStorage.clear();
    localStorage.setItem(
      "harbor.settings",
      JSON.stringify({ remoteStreamServerUrl: "http://192.168.1.20:11470" }),
    );
    localStorage.setItem("harbor.settings.shared", localStorage.getItem("harbor.settings")!);
    answer = async (_url, init) => {
      if (there && init?.mode === "no-cors") return new Response(null);
      throw new TypeError("Failed to fetch");
    };
    const root = createRoot(document.getElementById("root")!);
    await act(async () =>
      root.render(createElement(SettingsProvider, null, createElement(RemoteServerSection))),
    );
    await settle();
    assert.equal(document.querySelector("input")?.value, "http://192.168.1.20:11470");
    assert.equal(page().includes(old), says, page());
    await act(async () => root.unmount());
  }
});
