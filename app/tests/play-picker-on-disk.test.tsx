// BUG 476: with an unread add-on list its message took the page of a film that was on the disk.
import assert from "node:assert/strict";
import test, { after, beforeEach } from "node:test";
import { act, mount, open, twoPeople, wait } from "./helpers/two-people.tsx";
import type { DownloadItem } from "../src/lib/download/downloads-store.ts";

// The desktop shell answers when a test says so, which is how a slow disk looks.
let there: (() => void)[] = [];
let onDisk = true;
Object.assign(window, {
  __TAURI_INTERNALS__: {
    metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
    transformCallback: () => 1,
    invoke: (name: string) =>
      /exists|stat|size/.test(name)
        ? new Promise((done) =>
            there.push(() => done(onDisk && (name.includes("size") ? 5000 : true))),
          )
        : Promise.resolve(null),
  },
});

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
const { ViewProvider } = await import("../src/lib/view.tsx");
const { PlayPicker } = await import("../src/views/play-picker.tsx");
const { installFromUrl } = await import("../src/lib/addon-store.ts");
const { stremioSessionKey } = await import("../src/lib/stremio-session.ts");

const page = () =>
  mount(
    <AuthProvider>
      <TogetherProvider>
        <ViewProvider>
          <PlayPicker meta={{ id: film.metaId, type: "movie", name: "The Film" }} />
        </ViewProvider>
      </TogetherProvider>
    </AuthProvider>,
  );
const text = () => document.body.textContent ?? "";

const answer = async () => {
  await act(async () => there.forEach((go) => go()));
  await wait(50);
};
const settle = async () => {
  for (let step = 0; step < 4; step++) {
    await wait(150);
    await answer();
  }
};
const UNREAD = /Couldn't load your add-ons/;
const signIn = () =>
  localStorage.setItem(
    stremioSessionKey("alex"),
    JSON.stringify({ authKey: "key", user: { _id: "u", email: "" } }),
  );

beforeEach(() => {
  there = [];
  onDisk = true;
});
// The providers keep their clocks running.
after(() => setTimeout(() => process.exit(), 100));

test("no add-ons set up: the film on the disk is offered, not the page that asks for some", async () => {
  const close = await page();
  await wait(100);
  assert.match(text(), /Refresh/, "the page stays while the disk is asked");
  await answer();
  assert.match(text(), /On your disk/);
  assert.doesNotMatch(text(), /No playable streams/);
  await close();
});

test("the add-on list could not be read: the film on the disk is offered, and no message before it", async () => {
  signIn();
  const close = await page();
  await wait(100);
  assert.ok(there.length > 0, "the disk was asked");
  assert.doesNotMatch(text(), UNREAD);
  await answer();
  assert.match(text(), /On your disk/);
  assert.doesNotMatch(text(), UNREAD);
  await close();
});

test("nor is anything on the disk: the message comes", async () => {
  onDisk = false;
  signIn();
  const close = await page();
  await wait(100);
  await answer();
  assert.match(text(), UNREAD);
  await close();
});

test("with every source hidden, the film on the disk stands there without a refusal", async () => {
  const manifest = {
    ...{ id: "films.example", name: "Example films", version: "1.0.0", catalogs: [] },
    ...{ types: ["movie"], resources: ["stream"], idPrefixes: ["tt"] },
  };
  const title = "The.Film.1994.1080p.HDCAM.x264-ROW";
  globalThis.fetch = window.fetch = (async (input: unknown) => {
    const { hostname, pathname } = new URL(input instanceof Request ? input.url : String(input));
    if (pathname.includes(`/find/${film.metaId}`))
      return Response.json({ movie_results: [{ id: 901 }], tv_results: [] });
    if (pathname.endsWith("/movie/901"))
      return Response.json({
        ...{ id: 901, title: "The Film", imdb_id: film.metaId, release_date: "1994-01-01" },
        release_dates: {
          results: [{ iso_3166_1: "US", release_dates: [{ certification: "G" }] }],
        },
      });
    if (hostname !== "films.example") return Response.json({}, { status: 404 });
    if (pathname.endsWith("/manifest.json")) return Response.json(manifest);
    const behaviorHints = { filename: `${title}.mkv`, videoSize: 4e9 };
    return Response.json({
      streams: [
        { name: "Example films", title, url: `https://films.example/a.mkv`, behaviorHints },
      ],
    });
  }) as typeof fetch;
  const NONE = /None of these can be played here/;
  for (const pickerLayout of ["modern", "stremio"])
    for (const saved of [true, false]) {
      onDisk = saved;
      twoPeople("Pier", {
        ...{ pickerLayout, rdKey: "key", tmdbKey: "key" },
        streamHideCinema: true,
      });
      localStorage.setItem("harbor.downloads.v1", JSON.stringify([film]));
      await installFromUrl("https://films.example/manifest.json");
      const close = await page();
      try {
        await settle();
        assert.equal(/On your disk/.test(text()), saved, text());
        // A grown-up still learns why nothing else is there, and can look at it.
        assert.match(text(), /hidden/);
        assert.doesNotMatch(text(), NONE);
        await open("Sam");
        await settle();
        assert.equal(/On your disk/.test(text()), saved, text());
        assert.equal(NONE.test(text()), !saved, text());
      } finally {
        await close();
      }
    }
});
