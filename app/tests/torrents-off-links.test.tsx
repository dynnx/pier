// A download from a streaming server and a pasted link to one join a torrent too (BUG 784).
import assert from "node:assert/strict";
import test from "node:test";
import { act, chosen, mount, open, twoPeople, wait } from "./helpers/two-people.tsx";

const starts: string[] = [];
const running = new Map<string, (why: Error) => void>();
Object.assign(window, {
  __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener() {} },
  __TAURI_INTERNALS__: {
    metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
    transformCallback: () => 1,
    invoke: async (name: string, args: { id: string; url: string }) => {
      if (name === "download_start") {
        starts.push(args.url);
        return new Promise((_, fail) => running.set(args.id, fail));
      }
      if (name === "download_cancel")
        running.get(args.id)?.(
          Object.assign(new Error("Download canceled"), { name: "AbortError" }),
        );
      return /^(dvr|storage)_/.test(name) ? [] : null;
    },
  },
});
const store = await import("../src/lib/download/downloads-store.ts");
const gate = await import("../src/lib/torrent/direct-gate.ts");
const { UrlCard } = await import("../src/components/search/url-card.tsx");
const { ViewProvider, useView } = await import("../src/lib/view.tsx");
const { AuthProvider } = await import("../src/lib/auth.tsx");
const { TogetherProvider } = await import("../src/lib/together/provider.tsx");

const HASH = "cd".repeat(20);
const HOME = "http://192.168.1.50:11470";
const AWAY = "https://films.example";
const QUESTION = "Stream this via peer-to-peer?";
const page = () => document.body.textContent ?? "";

let made = 0;
const save = async (url: string) => {
  made += 1;
  const meta = { id: `tt78${made}`, type: "movie", name: `Boats ${made}` } as never;
  const id = await store.enqueueDownload({ meta, url, destinationPath: `/films/${made}.mkv` });
  await wait(60);
  return id;
};
const state = (id: string) => store.downloadById(id)?.status;
const set = async (what: object) => {
  await act(async () => chosen.update(what));
  await wait(60);
};
/** What it said, if it didn't go on. */
const tried = async (go: () => Promise<unknown>) => {
  let said = "";
  void go().catch((error) => (said = String(error)));
  await wait(60);
  return said;
};

for (const [label, server] of [
  ["at home", HOME],
  ["elsewhere", AWAY],
] as const)
  test(`with torrents off a download from a server ${label} is not gone on with`, async () => {
    gate.__resetDirectYesForTest();
    twoPeople("Pier", { remoteStreamServerUrl: server });
    const close = await mount(<p />);
    try {
      await open("Alex");
      const id = await save(`${server}/${HASH}/0`);
      assert.equal(state(id), "downloading");
      store.pauseDownload(id);
      await wait(60);
      let before = starts.length;
      // It began with a grown-up, so it also goes on while a child's profile is open.
      await open("Sam");
      assert.equal(await tried(() => store.resumeDownload(id)), "");
      assert.deepEqual([state(id), starts.length], ["downloading", before + 1]);
      await open("Alex");
      store.pauseDownload(id);
      await wait(60);
      await set({ torrentsDisabled: true });
      before = starts.length;
      assert.match(await tried(() => store.resumeDownload(id)), /Torrents are off/);
      assert.deepEqual([state(id), starts.length], ["paused", before]);
      await set({ torrentsDisabled: false });
      assert.equal(await tried(() => store.resumeDownload(id)), "");
      assert.deepEqual([state(id), starts.length], ["downloading", before + 1]);

      running.get(id)!(new Error("network"));
      await wait(60);
      assert.equal(state(id), "error");
      await set({ torrentsDisabled: true });
      before = starts.length;
      assert.match(await tried(() => store.retryDownload(id)), /Torrents are off/);
      assert.deepEqual([state(id), starts.length], ["error", before]);
      await set({ torrentsDisabled: false, neverWithoutDebrid: true });
      assert.match(await tried(() => store.retryDownload(id)), /only play through your debrid/);
      assert.equal(starts.length, before);
      await set({ neverWithoutDebrid: false });
      assert.equal(await tried(() => store.retryDownload(id)), "");
      assert.equal(starts.length, before + 1);
      store.cancelDownload(id);
      await wait(60);

      await set({ torrentsDisabled: true });
      const plain = await save(`${AWAY}/boats.mkv`);
      store.pauseDownload(plain);
      await wait(60);
      assert.equal(await tried(() => store.resumeDownload(plain)), "");
      assert.equal(state(plain), "downloading");
      store.cancelDownload(plain);
      await wait(60);
    } finally {
      await close();
    }
  });

test("a pasted link to a streaming server asks once, and stops with torrents off", async () => {
  gate.__resetDirectYesForTest();
  twoPeople("Pier", { remoteStreamServerUrl: HOME });
  let played: string[] = [];
  const Look = () => {
    const url = useView().player?.url;
    if (url && played.at(-1) !== url) played.push(url);
    return null;
  };
  const card = (raw: string) => (
    <AuthProvider>
      <TogetherProvider>
        <ViewProvider>
          <UrlCard key={raw} raw={raw} onClose={() => {}} />
          <Look />
        </ViewProvider>
      </TogetherProvider>
    </AuthProvider>
  );
  const press = async (label: string) => {
    const button = [...document.querySelectorAll("button")].find((b) => b.textContent === label);
    assert.ok(button, `${label} in ${page()}`);
    await act(async () => button.click());
    await wait(60);
  };
  const link = `${HOME}/${HASH}/0/Paper.Boats.mkv`;
  let close = await mount(card(link));
  try {
    await open("Alex");
    await press("Play");
    assert.ok(page().includes(QUESTION));
    await press("Back");
    assert.ok(!page().includes(QUESTION));
    await set({ torrentsDisabled: true });
    await press("Play");
    assert.match(page(), /Direct torrent streaming is turned off/);
    await set({ torrentsDisabled: false, neverWithoutDebrid: true });
    await press("Play");
    assert.match(page(), /only play through your debrid/);
    assert.deepEqual(played, []);
    await set({ neverWithoutDebrid: false });
    await press("Play");
    await press("Stream");
    assert.deepEqual(played, [link]);
    await close();
    played = [];
    // Any other link plays at once, as before.
    close = await mount(card(`${AWAY}/Paper.Boats.mkv`));
    await press("Play");
    assert.deepEqual(played, [`${AWAY}/Paper.Boats.mkv`]);
  } finally {
    await close();
  }
});
