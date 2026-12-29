// BUG 677: Big Picture's page of sources knew no finished downloads, so its message about add-ons
// came although the film was on the disk, and it came before the home servers were looked at.
import assert from "node:assert/strict";
import test, { after, beforeEach } from "node:test";
import { act, mount, twoPeople, wait } from "./helpers/two-people.tsx";
import type { DownloadItem } from "../src/lib/download/downloads-store.ts";

let onDisk = true;
Object.assign(window, {
  __TAURI_INTERNALS__: {
    metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
    transformCallback: () => 1,
    invoke: async (name: string) =>
      /exists|stat|size/.test(name) ? onDisk && (name.includes("size") ? 5000 : true) : null,
  },
});
// What is known of the home servers is read from here. It answers when a test says so, and badly.
let asked: IDBOpenDBRequest[] = [];
globalThis.indexedDB = window.indexedDB = {
  open() {
    const request = { error: new Error("no room") } as unknown as IDBOpenDBRequest;
    asked.push(request);
    return request;
  },
} as unknown as IDBFactory;
const serversFail = async () => {
  for (let round = 0; round < 5; round++) {
    await act(async () => asked.splice(0).forEach((one) => one.onerror?.({} as Event)));
    await wait(30);
  }
};

const film: DownloadItem = {
  id: "one",
  metaId: "tt0111161",
  title: "The Film",
  season: null,
  episode: null,
  path: "/films/film.mkv",
  status: "done",
  startedAt: 1,
} as DownloadItem;

// The animation player draws once as it loads.
Object.assign(document.createElement("canvas").constructor.prototype, {
  getContext: () => ({ fillRect() {} }),
});
class Watcher {
  observe() {}
  unobserve() {}
  disconnect() {}
}
Object.assign(globalThis, { ResizeObserver: Watcher, IntersectionObserver: Watcher });
twoPeople("Pier");
localStorage.setItem("harbor.downloads.v1", JSON.stringify([film]));

const { AuthProvider } = await import("../src/lib/auth.tsx");
const { TogetherProvider } = await import("../src/lib/together/provider.tsx");
const { ViewProvider, useView } = await import("../src/lib/view.tsx");
const { BpStreams } = await import("../src/views/big-picture/bp-streams.tsx");
const { enterBigPicture } = await import("../src/lib/big-picture.tsx");
const { stremioSessionKey } = await import("../src/lib/stremio-session.ts");

let played: string | undefined;
function Playing() {
  played = useView().player?.url;
  return null;
}
const page = (extra: object = {}) =>
  mount(
    <AuthProvider>
      <TogetherProvider>
        <ViewProvider>
          <Playing />
          <BpStreams
            meta={{ id: film.metaId, type: "movie", name: "The Film" }}
            onClose={() => {}}
            {...extra}
          />
        </ViewProvider>
      </TogetherProvider>
    </AuthProvider>,
  );
const rows = () =>
  [...document.querySelectorAll("button")].filter((one) => one.textContent?.includes(".mkv"));
const text = () => document.body.textContent ?? "";
const UNREAD = /Couldn't load your add-ons/;
const NONE = /No streaming sources yet/;
const signIn = () =>
  localStorage.setItem(
    stremioSessionKey("alex"),
    JSON.stringify({ authKey: "key", user: { _id: "u", email: "" } }),
  );

// These are the pages of Big Picture, where a film never plays inside a title's page.
enterBigPicture();
beforeEach(() => {
  enterBigPicture();
  asked = [];
  onDisk = true;
  localStorage.removeItem(stremioSessionKey("alex"));
});
// The providers keep their clocks running.
after(() => setTimeout(() => process.exit(), 100));

for (const [name, before, extra] of [
  ["the add-on list could not be read", signIn, {}],
  ["the add-on list could not be read, started by itself", signIn, { autoPlay: true }],
  ["no add-ons are set up", () => {}, {}],
] as const)
  test(`${name}: a finished download is offered and plays`, async () => {
    before();
    const close = await page(extra);
    await wait(200);
    await serversFail();
    assert.doesNotMatch(text(), UNREAD);
    assert.doesNotMatch(text(), NONE);
    const row = [...document.querySelectorAll("button")].find((one) =>
      one.textContent?.includes("film.mkv"),
    );
    assert.ok(row, "the film has a row");
    await act(async () => row.click());
    await wait();
    assert.equal(played, film.path);
    await close();
  });

test("the message waits until the home servers were looked at, also when that fails", async () => {
  onDisk = false;
  signIn();
  const close = await page();
  await wait(200);
  assert.ok(asked.length > 0, "the home servers were asked");
  assert.doesNotMatch(text(), UNREAD);
  await serversFail();
  assert.match(text(), UNREAD);
  await close();
});

// The second file comes on top of the first, so the library has both then.
for (const [name, path, plays] of [
  ["the same file in the library is one file, and plays by itself", film.path, film.path],
  ["another file in the library makes it a choice of two", "/library/other.mkv", undefined],
] as const)
  test(`with local files first, ${name}`, async () => {
    const library = await import("../src/lib/local-library.ts");
    const ready = library.localLibraryReady();
    await serversFail();
    await ready;
    twoPeople("Pier", {
      playbackSourcePreference: "local",
      _playbackSourcePreferenceV1: true,
      _playbackSourcePreferenceV2: true,
    });
    const entry = {
      id: path,
      path,
      filename: path.split("/").at(-1)!,
      title: "The Film",
      year: 1994,
      type: "movie",
      imdbId: film.metaId,
      tmdbId: 278,
      addedAt: 1,
    };
    library.addLocalEntries([entry as never], true);
    played = undefined;
    const close = await page({ applyPreference: true });
    await wait(200);
    await serversFail();
    await wait(150);
    try {
      assert.equal(played, plays);
      if (!plays) assert.equal(rows().length, 2);
    } finally {
      await close();
    }
  });
