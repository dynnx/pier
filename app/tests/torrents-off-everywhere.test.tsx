// "Torrents off" and a grown-up's yes also count for a saved streaming server, a ready-made link to
// one and a pasted magnet (BUG 784).
import assert from "node:assert/strict";
import test from "node:test";
import { act, chosen, mount, open, twoPeople, wait } from "./helpers/two-people.tsx";

const { resolveStream } = await import("../src/lib/streams/resolve.ts");
const { MagnetCard } = await import("../src/components/search/magnet-card.tsx");
const { DebridStopModal } = await import("../src/components/debrid-stop-modal.tsx");
const { answerDebridStop } = await import("../src/lib/debrid/stop-prompt.ts");
const { ViewProvider } = await import("../src/lib/view.tsx");
const { AuthProvider } = await import("../src/lib/auth.tsx");
const { TogetherProvider } = await import("../src/lib/together/provider.tsx");
const { canReuseRecentRemotePlayback } = await import("../src/lib/player/continue-playback.ts");
const { useKeyboardNavigation } = await import("../src/lib/keyboard-navigation.ts");
const gate = await import("../src/lib/torrent/direct-gate.ts");

const HASH = "ab".repeat(20);
const HOME = "http://192.168.1.50:11470";
const AWAY = "https://films.example";
const ASK = "This can't be played right now. Ask a grown-up.";
const QUESTION = "Stream this via peer-to-peer?";
const page = () => document.body.textContent ?? "";

/** A saved streaming server that has the torrent. */
let asked: string[] = [];
globalThis.fetch = window.fetch = (async (input: unknown) => {
  const url = String(input);
  if (!url.startsWith(HOME) && !url.startsWith(AWAY))
    return Response.json({ error: "not here" }, { status: 404 });
  if (url.includes(HASH)) asked.push(url);
  return Response.json({ files: [{ name: "Paper.Boats.mkv", length: 9e8 }] });
}) as typeof fetch;

type Source = { infoHash?: string; url?: string };
const bare: Source = { infoHash: HASH };
const link = (server: string): Source => ({ url: `${server}/${HASH}/0` });
const play = (stream: Source, debrids: object[] = [], force = false) =>
  resolveStream(
    { name: "Paper Boats", cached: {}, sources: [], ...stream } as never,
    debrids as never,
    new AbortController().signal,
    true,
    force,
    undefined,
    undefined,
    false,
  );
const rd = {
  slug: "rd",
  playableUrl: async () => ({ ok: true, data: { url: "https://rd.example/a.mkv", filesize: 9e8 } }),
};

/** Pier Server whose owner left torrents out (HARBOR_TORRENTS=0). */
const serverWithout = (on: boolean) => {
  const can = { torrents: false, recordings: false, saved: false };
  window.__HARBOR_SERVER__ = on
    ? ({ page: "p", version: "1", ffmpeg: true, can } as never)
    : undefined;
};

for (const server of [HOME, AWAY])
  test(`torrents that are off don't play from ${server === HOME ? "a server at home" : "one elsewhere"} either`, async () => {
    gate.__resetDirectYesForTest();
    twoPeople("Pier", { remoteStreamServerUrl: server });
    const close = await mount(null);
    const sources = [bare, link(server), { ...bare, ...link(server) }];
    try {
      await open("Alex");
      for (const source of sources) assert.ok((await play(source)).ok, JSON.stringify(source));
      const reused = {
        playedAt: Date.now(),
        requiresSourceRefresh: false,
        src: { url: link(server).url, streamRef: {} },
      } as never;
      assert.equal(canReuseRecentRemotePlayback(reused), true);
      for (const off of ["settings", "server"]) {
        if (off === "settings") await act(async () => chosen.update({ torrentsDisabled: true }));
        else {
          await act(async () => chosen.update({ torrentsDisabled: false }));
          serverWithout(true);
        }
        asked = [];
        for (const source of sources)
          for (const force of [false, true]) {
            const result = await play(source, [], force);
            assert.equal(!result.ok && result.code, "direct-torrent-disabled", `${off} ${force}`);
          }
        assert.equal(canReuseRecentRemotePlayback(reused), false);
        // Not even after a yes: off is off.
        gate.agreeToDirect("tt901||", HASH);
        gate.agreeToDownload(HASH);
        assert.equal(gate.directAllowedFor(HASH), false);
        assert.deepEqual(asked, [], off);
      }
      serverWithout(false);
      // Debrid plays the same torrents, off or on.
      for (const torrentsDisabled of [true, false]) {
        await act(async () => chosen.update({ torrentsDisabled, rdKey: "key" }));
        for (const source of sources) {
          const result = await play(source, [rd]);
          assert.equal(result.ok && result.via, "rd");
        }
      }
      assert.deepEqual(asked, []);
    } finally {
      serverWithout(false);
      await close();
    }
  });

const magnetCard = () => {
  const sent = { closed: 0, left: 0 };
  const card = (
    <AuthProvider>
      <TogetherProvider>
        <ViewProvider>
          <Keys left={() => sent.left++} />
          <MagnetCard raw={`magnet:?xt=urn:btih:${HASH}`} onClose={() => sent.closed++} />
          <DebridStopModal />
        </ViewProvider>
      </TogetherProvider>
    </AuthProvider>
  );
  return { sent, card };
};
// jsdom lays nothing out, and the key handling skips what has no size.
const size = new window.DOMRect(0, 0, 800, 600);
window.HTMLElement.prototype.getBoundingClientRect = () => size;
window.HTMLElement.prototype.getClientRects = () => [size] as never;
for (const name of ["HTMLInputElement", "HTMLTextAreaElement", "HTMLSelectElement"] as const)
  Object.assign(globalThis, { [name]: window[name] });

/** The app's own key handling, which hears a key before anything in the search does. */
function Keys({ left }: { left: () => void }) {
  useKeyboardNavigation({ onBack: () => (left(), true) });
  return null;
}
const press = async (label: string) => {
  const button = [...document.querySelectorAll("button")].find((b) => b.textContent === label);
  assert.ok(button, `${label} in ${page()}`);
  await act(async () => button.click());
  await wait(60);
};

test("a pasted magnet asks once before it goes to a saved server, and stops with torrents off", async () => {
  gate.__resetDirectYesForTest();
  twoPeople("Pier", { remoteStreamServerUrl: HOME });
  const { sent, card } = magnetCard();
  let close = await mount(card);
  try {
    await open("Alex");
    asked = [];
    await press("Play");
    assert.ok(page().includes(QUESTION));
    await press("Back");
    assert.ok(!page().includes(QUESTION));
    await press("Play");
    await act(async () =>
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", cancelable: true })),
    );
    assert.ok(!page().includes(QUESTION));
    assert.equal(sent.left, 0, "Escape leaves the search open");
    assert.deepEqual(asked, []);
    await act(async () => chosen.update({ torrentsDisabled: true }));
    await press("Play");
    assert.match(page(), /Direct torrent streaming is turned off/);
    assert.deepEqual(asked, []);
    assert.equal(sent.closed, 0);
    await act(async () => chosen.update({ torrentsDisabled: false }));
    await press("Play");
    await act(async () =>
      document.querySelector<HTMLInputElement>("input[type=checkbox]")!.click(),
    );
    await press("Stream");
    assert.equal(asked.length, 1);
    assert.equal(sent.closed, 1);
    // "Always" was ticked, so the next one isn't asked about.
    assert.equal(chosen.settings.torrentYes, true);
    await close();
    close = await mount(card);
    await press("Play");
    assert.equal(sent.closed, 2);
  } finally {
    await close();
  }
});

test("a child stays stopped in all of them, without a question", async () => {
  gate.__resetDirectYesForTest();
  twoPeople("Pier", { remoteStreamServerUrl: HOME });
  const { sent, card } = magnetCard();
  const close = await mount(card);
  try {
    await open("Alex");
    for (const off of [false, true]) {
      await act(async () => chosen.update({ torrentsDisabled: off }));
      await open("Sam");
      asked = [];
      for (const source of [bare, link(HOME), { ...bare, ...link(HOME) }])
        assert.equal((await play(source)).ok, false);
      serverWithout(true);
      assert.equal((await play(bare)).ok, false);
      serverWithout(false);
      await press("Play");
      assert.ok(page().includes(ASK));
      assert.ok(!page().includes(QUESTION));
      await act(async () => answerDebridStop("close"));
      await wait();
      assert.deepEqual(asked, []);
      assert.equal(sent.closed, 0);
      await open("Alex");
    }
  } finally {
    serverWithout(false);
    await close();
  }
});
