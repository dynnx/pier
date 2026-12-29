// Links, files and playlist films have no page and no rating of their own. In a child's profile they
// ask for the parent PIN, unless their name is that of a title with a known one (BUG 694). What a
// grown-up started without a rating ends when the open profile becomes a child's (BUG 700).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import type { ReactNode } from "react";
import ts from "typescript";
import type { Meta } from "../src/lib/cinemeta.ts";
import type { PlayerSrc } from "../src/lib/view.tsx";
import { act, mount, now, open, twoPeople, wait } from "./helpers/two-people.tsx";

globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as never;
/** Everything is on the screen. */
globalThis.IntersectionObserver = class {
  told: IntersectionObserverCallback;
  constructor(told: IntersectionObserverCallback) {
    this.told = told;
  }
  observe(target: Element) {
    const entry = { target, isIntersecting: true, intersectionRatio: 1 };
    queueMicrotask(() => this.told([entry as never], this as never));
  }
  unobserve() {}
  disconnect() {}
} as never;

globalThis.self ??= window;
const canvas = new Proxy({}, { get: () => () => ({ data: [] }), set: () => true });
window.HTMLCanvasElement.prototype.getContext = () => canvas as never;
window.Element.prototype.scrollTo = () => {};

/** What Cinemeta finds by name, with the rating TMDB has for it. */
const FILMS = [
  { id: 901, name: "Paper Boats", releaseInfo: "2011", rating: "G" },
  { id: 902, name: "Night Harbour", releaseInfo: "2012", rating: "R" },
  { id: 903, name: "Two Winters", releaseInfo: "2010", rating: "G" },
  { id: 904, name: "Two Winters", releaseInfo: "2013", rating: "R" },
  { id: 905, name: "Paper Boats Return", releaseInfo: "2014", rating: "G" },
  { id: 906, name: "Nobody Rated It", releaseInfo: "2015", rating: "" },
  { id: 911, name: "Blade Runner 2049", releaseInfo: "2017", rating: "G" },
  { id: 912, name: "Blade Runner", releaseInfo: "1982", rating: "R" },
  { id: 913, name: "1917", releaseInfo: "2019", rating: "G" },
  { id: 914, name: "2012", releaseInfo: "2009", rating: "G" },
  { id: 915, name: "Wonder Woman 1984", releaseInfo: "2020", rating: "G" },
  { id: 916, name: "Wonder Woman", releaseInfo: "2017", rating: "R" },
  { id: 917, name: "Sea", releaseInfo: "1998", rating: "G" },
  { id: 918, name: "Sea", releaseInfo: "1999", rating: "R" },
  { id: 919, name: "Reef", releaseInfo: "1998", rating: "G" },
  { id: 920, name: "Reef 1999", releaseInfo: "2015", rating: "G" },
];
const asked: string[] = [];
globalThis.fetch = window.fetch = (async (input: unknown) => {
  const { pathname } = new URL(input instanceof Request ? input.url : String(input));
  asked.push(pathname);
  if (pathname.includes("/catalog/movie/"))
    return Response.json({
      metas: FILMS.filter((film) => pathname.includes(film.name.split(" ")[0])).map((film) => ({
        ...film,
        id: `tt${film.id}`,
        type: "movie",
      })),
    });
  if (pathname.includes("/catalog/")) return Response.json({ metas: [] });
  const found = /find\/tt(\d+)/.exec(pathname);
  if (found) return Response.json({ movie_results: [{ id: +found[1] }], tv_results: [] });
  const film = FILMS.find((one) => pathname.endsWith(`/movie/${one.id}`));
  if (!film) return Response.json({}, { status: 404 });
  const release_dates = [{ certification: film.rating }];
  return Response.json({
    id: film.id,
    title: film.name,
    release_dates: { results: [{ iso_3166_1: "US", release_dates }] },
  });
}) as typeof fetch;

const { hashProfilePassword } = await import("../src/lib/profile-password.ts");
const { useKidLimit } = await import("../src/lib/kids-age.ts");
const { KidPlayGate } = await import("../src/components/kid-play-gate.tsx");
const { KidsDetailView } = await import("../src/views/kids-detail.tsx");
const { BpKidTitle } = await import("../src/views/big-picture/bp-grown-up-page.tsx");
const { enterBigPicture, exitBigPicture, getBigPictureState, pushBigPicture } =
  await import("../src/lib/big-picture.tsx");
const { chooseAnotherSource, onViewingOver } = await import("../src/lib/kid-viewing.ts");
const { addLocalEntries, readLocalLibrary } = await import("../src/lib/local-library.ts");
const { localPlayerSrc } = await import("../src/lib/local-library/player-src.ts");
const { AuthProvider } = await import("../src/lib/auth.tsx");
const { TogetherProvider } = await import("../src/lib/together/provider.tsx");
const { ViewProvider, useView } = await import("../src/lib/view.tsx");
const { MediaFavoritesProvider } = await import("../src/lib/media-favorites.tsx");
const { ContextMenuProvider } = await import("../src/lib/context-menu.tsx");
const { LocalCwRow } = await import("../src/views/library/local-tab/cw-row.tsx");
const { saveLocalCw } = await import("../src/lib/local-cw.ts");
const { emitOpenLocalFile, onOpenLocalFile } = await import("../src/lib/deep-link.ts");

let view: ReturnType<typeof useView>;
/** As App has them: the page on top, and the player above everything. */
function Pages() {
  view = useView();
  const kid = useKidLimit() !== null;
  const top = getBigPictureState().stack.at(-1);
  return (
    <>
      {kid && view.topKind === "meta" && view.meta && (
        <KidsDetailView key={view.meta.id} meta={view.meta} />
      )}
      {kid && !view.player && top?.kind === "detail" && (
        <BpKidTitle key={top.metaId} metaId={top.metaId}>
          <i data-page />
        </BpKidTitle>
      )}
      {view.player && (
        <KidPlayGate key={view.player.meta.id} meta={view.player.meta} src={view.player}>
          <b data-plays={view.player.url} />
        </KidPlayGate>
      )}
    </>
  );
}
const begin = (row: ReactNode = null) =>
  mount(
    <AuthProvider>
      <TogetherProvider>
        <ViewProvider>
          <MediaFavoritesProvider>
            <ContextMenuProvider>
              <Pages />
              {row}
            </ContextMenuProvider>
          </MediaFavoritesProvider>
        </ViewProvider>
      </TogetherProvider>
    </AuthProvider>,
  );
const source = (id: string, name: string, more: Partial<PlayerSrc> = {}): PlayerSrc => ({
  meta: { id, type: "movie", name } as Meta,
  url: `https://films.example/${encodeURIComponent(id)}`,
  title: name,
  ...more,
});
const play = async (src: PlayerSrc) => {
  await act(async () => view.openPlayer(src));
  await wait(120);
};
const plays = () => document.querySelector<HTMLElement>("[data-plays]")?.dataset.plays ?? null;
const pinField = () => document.querySelector<HTMLInputElement>('input[type="tel"]');
async function type(pin: string) {
  await act(async () => {
    const field = pinField()!;
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!.call(
      field,
      pin,
    );
    field.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
  await wait(300);
}
async function limitSam(pin: string | null) {
  const sam = now.profiles.find((one) => one.name === "Sam")!;
  const parentPinHash = pin && (await hashProfilePassword(pin));
  await act(async () => now.updateProfile(sam.id, { kid: { ...sam.kid!, parentPinHash } }));
}

const UNKNOWN = [
  source("url:https://films.example/a.mp4", "a.mp4"),
  source("magnet:aaaa", "Some home video"),
  source("magnet:cccc", "Paper Boats · 2011 · 1080p"),
  source("torbox:web:1:2", "Two Winters.mkv"),
  source("torbox:web:1:3", "Paper Boats.1999.mkv"),
  source("url:https://films.example/x.mkv", "Paper.Boats.XXX.2011.mkv"),
  source("vod:7", "Something else"),
];
for (const src of UNKNOWN)
  test(`"${src.title}" asks for the parent PIN, which starts that one only`, async () => {
    twoPeople("Pier", { tmdbKey: "key" });
    const close = await begin();
    try {
      await limitSam("8642");
      await open("Sam");
      await play(src);
      assert.equal(plays(), null);
      assert.ok(pinField(), "no PIN was asked for");
      assert.match(document.body.textContent!, /doesn't know this title's age rating/);
      await type("1111");
      assert.equal(plays(), null);
      await type("8642");
      assert.equal(plays(), src.url);
      await act(async () => view.exitPlayback());
      assert.equal(view.topKind, "home", "an empty page stayed behind the player");
      await play(source("url:https://films.example/b.mp4", "b.mp4"));
      assert.equal(plays(), null, "the PIN opened the next link too");
    } finally {
      await close();
    }
  });

test("without a parent PIN a link stays shut, with the same line", async () => {
  twoPeople("Pier", { tmdbKey: "key" });
  const close = await begin();
  try {
    await open("Sam");
    await play(UNKNOWN[0]);
    assert.equal(plays(), null);
    assert.ok(!pinField());
    assert.match(document.body.textContent!, /doesn't know this title's age rating/);
  } finally {
    await close();
  }
});

test("a name that is one title goes by that title's rating", async () => {
  twoPeople("Pier", { tmdbKey: "key" });
  const close = await begin();
  try {
    await limitSam("8642");
    await open("Sam");
    const good = source("torbox:web:2:0", "Paper Boats · 2011 · 1080p");
    await play(good);
    assert.equal(plays(), good.url);
    await act(async () => view.exitPlayback());
    const winters = source("torbox:web:2:1", "Two.Winters.2010.1080p.WEB-DL.mkv");
    await play(winters);
    assert.equal(plays(), winters.url);
    await act(async () => view.exitPlayback());
    const listed = source("vod:9", "Night Harbour");
    listed.meta.releaseInfo = "2012";
    await play(listed);
    assert.equal(plays(), null);
    assert.equal(view.meta?.id, "tt902");
    assert.ok(!pinField(), "a PIN was asked for a film that is too old");
  } finally {
    await close();
  }
});

test("a number at the end of a name is its year only where that fits (BUG 717)", async () => {
  twoPeople("Pier", { tmdbKey: "key" });
  const close = await begin();
  const start = async (name: string, releaseInfo?: string) => {
    const src = source(`vod:717:${name}:${releaseInfo}`, name);
    src.meta.releaseInfo = releaseInfo;
    await play(src);
    const started = plays() === src.url;
    const pin = pinField() !== null;
    await act(async () => view.exitPlayback());
    return started ? "plays" : pin ? "PIN" : view.meta?.id;
  };
  try {
    await limitSam("8642");
    await open("Sam");
    for (const name of [
      "Blade Runner 2049",
      "1917",
      "2012",
      "Wonder Woman 1984",
      "Blade.Runner.2049.2017.1080p.WEB-DL.mkv",
      "1917 (2019)",
      "2012.2009.720p.mkv",
      "Wonder.Woman.1984.2020.1080p.mkv",
      "Paper Boats 2012",
      "Blade Runner 2049 (2018)",
    ])
      assert.equal(await start(name), "plays", name);
    assert.equal(await start("Blade Runner 2049", "2017"), "plays");
    for (const name of [
      "Paper Boats 2049",
      "Paper Boats 1999",
      "Two Winters 2020",
      "1918",
      "Blade Runner",
      "Blade Runner 2049 2030",
      "Wonder Woman 1984 (2017)",
      "Blade Runner 2048",
    ])
      assert.equal(await start(name), "PIN", name);
    assert.equal(await start("2012", "2020"), "PIN");
    assert.equal(await start("Reef 1999"), "PIN", "two films could be meant");
    assert.equal(await start("Sea 1998.mkv"), "plays");
    assert.equal(await start("Sea 1999.mkv"), "tt918", "a PIN could open what is too old");
    assert.equal(await start("Blade Runner 1982"), "tt912", "the older film is not for a child");
  } finally {
    await close();
  }
});

test("on the TV the same page starts it after the PIN", async () => {
  twoPeople("Pier", { tmdbKey: "key" });
  const close = await begin();
  try {
    await limitSam("8642");
    await open("Sam");
    await act(async () => enterBigPicture());
    const before = getBigPictureState().stack.length;
    await play(UNKNOWN[0]);
    assert.equal(plays(), null);
    const top = getBigPictureState().stack.at(-1)!;
    assert.equal(top.kind === "detail" && top.metaId, `movie:${UNKNOWN[0].meta.id}`);
    for (const digit of "8642") {
      const key = [...document.querySelectorAll("button")].find((b) => b.textContent === digit);
      await act(async () => key!.click());
    }
    await wait(300);
    assert.equal(plays(), UNKNOWN[0].url);
    assert.equal(getBigPictureState().stack.length, before);
  } finally {
    await act(async () => exitBigPicture());
    await close();
  }
});

test("a grown-up's link starts at once, and nobody is asked what it is", async () => {
  twoPeople("Pier", { tmdbKey: "key" });
  const close = await begin();
  try {
    asked.length = 0;
    await play(UNKNOWN[0]);
    assert.equal(plays(), UNKNOWN[0].url);
    assert.deepEqual(
      asked.filter((one) => one.includes("/catalog/")),
      [],
    );
  } finally {
    await close();
  }
});

const file = (id: string, filename: string, more: object = {}) => ({
  id,
  path: `/films/${filename}`,
  filename,
  title: filename,
  year: null,
  type: "movie" as const,
  addedAt: 1,
  ...more,
});
test("a file of the library asks unless it is surely a title with a known rating", async () => {
  twoPeople("Pier", { tmdbKey: "key", animeSourceSwitch: false });
  addLocalEntries([
    file("home", "Holiday.mkv"),
    file("guess", "paper_boats_cut.mkv", {
      title: "Paper Boats",
      imdbId: "tt901",
      needsReview: true,
    }),
    file("named", "Two.Winters.2010.mkv"),
    file("sure", "pb.mkv", { title: "Paper Boats", imdbId: "tt901" }),
    file("old", "nh.mkv", { title: "Night Harbour", imdbId: "tt902" }),
  ]);
  const srcOf = (id: string) => localPlayerSrc(readLocalLibrary().find((one) => one.id === id)!);
  const opened = source("local:/elsewhere/clip.mp4", "clip", { url: "/elsewhere/clip.mp4" });
  const close = await begin();
  try {
    await limitSam("8642");
    for (const src of [srcOf("home"), srcOf("guess"), opened]) {
      await play(src);
      assert.equal(plays(), src.url, "a grown-up was asked");
      await act(async () => view.exitPlayback());
    }
    await open("Sam");
    for (const src of [srcOf("home"), srcOf("guess"), opened]) {
      await play(src);
      assert.equal(plays(), null, src.url);
      assert.ok(pinField(), src.url);
      await type("8642");
      assert.equal(plays(), src.url);
      await act(async () => view.exitPlayback());
      await play(src);
      assert.equal(plays(), null, "one PIN was enough for a second viewing");
      await act(async () => view.openMeta(null));
    }
    for (const id of ["named", "sure"]) {
      await play(srcOf(id));
      assert.equal(plays(), srcOf(id).url);
      await act(async () => view.exitPlayback());
    }
    await play(srcOf("old"));
    assert.equal(plays(), null);
    assert.ok(!pinField());
  } finally {
    await close();
  }
});

/** What App does with a file from the system, taken out of it: App itself is too big to start here. */
function openedWithPier(openPlayer: (src: PlayerSrc) => void): (path: string) => void {
  const app = readFileSync("src/App.tsx", "utf8");
  const tree = ts.createSourceFile("App.tsx", app, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let handler = "";
  const look = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && node.expression.getText() === "onOpenLocalFile")
      handler = node.arguments[0].getText();
    ts.forEachChild(node, look);
  };
  look(tree);
  assert.ok(handler, "App no longer listens for a file from the system");
  return new Function("openPlayer", ts.transpile(`return ${handler}`))(openPlayer);
}
test("a file opened with Pier asks, also one the library only guessed", async () => {
  twoPeople("Pier", { tmdbKey: "key" });
  addLocalEntries([
    file("guess", "paper_boats_cut.mkv", {
      title: "Paper Boats",
      imdbId: "tt901",
      needsReview: true,
    }),
    file("sure", "pb.mkv", { title: "Paper Boats", imdbId: "tt901" }),
  ]);
  const close = await begin();
  const stop = onOpenLocalFile(openedWithPier((src) => view.openPlayer(src)));
  const openFile = async (path: string) => {
    await act(async () => emitOpenLocalFile(path));
    await wait(120);
  };
  try {
    await limitSam("8642");
    await openFile("/elsewhere/clip.mp4");
    assert.equal(plays(), "/elsewhere/clip.mp4", "a grown-up was asked");
    await act(async () => view.exitPlayback());
    await open("Sam");
    for (const path of ["/elsewhere/clip.mp4", "/films/paper_boats_cut.mkv"]) {
      await openFile(path);
      assert.equal(plays(), null, path);
      assert.ok(pinField(), path);
      await type("8642");
      assert.equal(plays(), path);
      await act(async () => view.exitPlayback());
    }
    await openFile("/films/pb.mkv");
    assert.equal(plays(), "/films/pb.mkv");
  } finally {
    stop();
    await close();
  }
});

test("a file in Continue Watching asks, also when its place is kept under a guessed title", async () => {
  twoPeople("Pier", { tmdbKey: "key" });
  addLocalEntries([
    file("home", "Holiday.mkv"),
    file("winters", "two_winters_cut.mkv", {
      title: "Winters, my cut",
      imdbId: "tt903",
      needsReview: true,
    }),
  ]);
  const close = await begin(<LocalCwRow />);
  try {
    await limitSam("8642");
    await open("Sam");
    for (const [id, name, path] of [
      ["local:home", "Holiday.mkv", "/films/Holiday.mkv"],
      ["tt903", "Winters, my cut", "/films/two_winters_cut.mkv"],
    ]) {
      await act(async () =>
        saveLocalCw(
          {
            id,
            type: "movie",
            name,
            videoId: id,
            positionMs: 600_000,
            durationMs: 5_400_000,
            t: Date.now(),
          },
          "sam",
        ),
      );
      await wait();
      const card = [...document.querySelectorAll<HTMLElement>("button[aria-label]")].find((one) =>
        one.getAttribute("aria-label")!.startsWith(`Play ${name}`),
      );
      assert.ok(card, `${name} is not in Continue Watching: ${document.body.textContent}`);
      await act(async () => card.click());
      await wait(200);
      assert.equal(plays(), null, path);
      assert.ok(pinField(), path);
      await type("8642");
      assert.equal(plays(), path);
      await act(async () => view.exitPlayback());
    }
  } finally {
    await close();
  }
});

const RATED = source("tmdb:movie:906", "Nobody Rated It");
for (const src of [RATED, UNKNOWN[0]])
  test(`one PIN is for one viewing of "${src.title}"`, async () => {
    twoPeople("Pier", { tmdbKey: "key" });
    const close = await begin();
    try {
      await limitSam("8642");
      await open("Sam");
      if (src === RATED) await act(async () => view.openMeta(src.meta));
      else await play(src);
      await wait(120);
      assert.ok(pinField());
      await type("8642");
      if (src === RATED) await play(src);
      assert.equal(plays(), src.url);
      // The stream was lost and found again, another one was picked, and the small window.
      const again = { ...src, url: `${src.url}?again` };
      await act(async () => view.replacePlayerSrc(again));
      await wait(60);
      assert.equal(plays(), again.url);
      await act(async () => {
        view.exitPlayback();
        view.openPicker(src.meta, undefined, { autoPlay: true, attempt: 1 });
      });
      await wait(60);
      await play(src);
      assert.equal(plays(), src.url, "another source asked for the PIN");
      for (const docked of [true, false]) {
        await act(async () => view.setPipDocked(docked));
        await wait();
      }
      assert.equal(plays(), src.url);
      await act(async () => view.exitPlayback());
      await wait(120);
      if (src === RATED) assert.ok(pinField(), "its page stayed open");
      await play(src);
      assert.equal(plays(), null, "the PIN was good for a second viewing");
      await wait(60);
      await type("8642");
      if (src === RATED) await play(src);
      assert.equal(plays(), src.url);
    } finally {
      await close();
    }
  });

test("a yes is for its own title only, and another title ends the viewing", async () => {
  twoPeople("Pier", { tmdbKey: "key" });
  const close = await begin();
  try {
    await limitSam("8642");
    await open("Sam");
    await act(async () => view.openMeta(RATED.meta));
    await wait(120);
    // Only the count of wrong PINs is written, and what was opened before, a moment later.
    const saved = () => ({
      ...localStorage,
      "harbor.pin.tries.v1": "",
      "harbor.discover.v1.sam": "",
    });
    const kept = saved();
    await type("8642");
    assert.ok(!pinField());
    assert.deepEqual(saved(), kept, "the yes was saved");
    await play(UNKNOWN[0]);
    assert.equal(plays(), null, "a yes for one title opened another");
    await play(RATED);
    assert.equal(plays(), RATED.url, "the unused yes was lost");
    await act(async () => view.replacePlayerSrc(UNKNOWN[1]));
    await wait(120);
    assert.equal(plays(), null, "the next in line didn't ask");
    await play(RATED);
    assert.equal(plays(), null, "the first title was still open");
  } finally {
    await close();
  }
});

test("on the TV another source doesn't ask, and the page asks again after the film", async () => {
  twoPeople("Pier", { tmdbKey: "key" });
  const close = await begin();
  const over: string[] = [];
  const stop = onViewingOver((id) => over.push(id));
  const page = () => document.querySelector("[data-page]") !== null;
  try {
    await limitSam("8642");
    await open("Sam");
    await act(async () => {
      enterBigPicture();
      pushBigPicture({ kind: "detail", metaId: `movie:${RATED.meta.id}` });
    });
    await wait(120);
    assert.equal(page(), false);
    for (const digit of "8642") {
      const key = [...document.querySelectorAll("button")].find((b) => b.textContent === digit);
      await act(async () => key!.click());
    }
    await wait(300);
    assert.ok(page());
    await play(RATED);
    assert.equal(plays(), RATED.url);
    // As the TV shell does when the player asks for another source: the player goes, its list opens.
    await act(async () => {
      view.exitPlayback();
      chooseAnotherSource(RATED.meta.id);
    });
    await wait(60);
    assert.ok(page(), "the list of sources asked for the PIN");
    assert.deepEqual(over, []);
    await play(RATED);
    assert.equal(plays(), RATED.url);
    await act(async () => view.exitPlayback());
    await wait(60);
    assert.equal(page(), false, "the page stayed open");
    assert.deepEqual(over, [RATED.meta.id]);
  } finally {
    stop();
    await act(async () => exitBigPicture());
    await close();
  }
});

test("the next file by itself asks again", async () => {
  twoPeople("Pier", { tmdbKey: "key" });
  const parts = [1, 2].map((episode) =>
    file(`e${episode}`, `Ours.S01E0${episode}.mkv`, { type: "show", season: 1, episode }),
  );
  addLocalEntries(parts);
  const [one, two] = parts.map((part) =>
    localPlayerSrc(readLocalLibrary().find((entry) => entry.id === part.id)!),
  );
  const close = await begin();
  try {
    await limitSam("8642");
    await open("Sam");
    await play(one);
    await type("8642");
    assert.equal(plays(), one.url);
    await act(async () => view.replacePlayerSrc(two));
    await wait(120);
    assert.equal(plays(), null);
    assert.ok(pinField());
    await type("8642");
    assert.equal(plays(), two.url);
  } finally {
    await close();
  }
});

const CHANNEL = source("iptv:5", "News", { isLive: true });
const kid = { age: 7, curfewMinutes: null, parentPinHash: null };
for (const [how, become] of [
  ["is made a child's", async () => now.updateProfile("sam", { kid })],
  ["is left for a child's", async () => open("Sam")],
] as const)
  test(`a channel ends when the open profile ${how}, and a film for children ${how === "is made a child's" ? "goes on" : "ends too"}`, async () => {
    for (const [src, goesOn] of [
      [CHANNEL, false],
      [source("vod:site:1:2", "Live talk", { isLive: true }), false],
      [source("tmdb:movie:901", "Paper Boats"), how === "is made a child's"],
      [source("tmdb:movie:902", "Night Harbour"), false],
    ] as const) {
      twoPeople("Pier", { tmdbKey: "key", animeSourceSwitch: false });
      const close = await begin();
      try {
        if (how === "is made a child's") {
          await act(async () => now.updateProfile("sam", { kid: null }));
          await open("Sam");
        }
        await play(src);
        assert.equal(plays(), src.url);
        await act(async () => void (await become()));
        await wait(120);
        assert.equal(plays(), goesOn ? src.url : null, src.title);
      } finally {
        await close();
      }
    }
  });

test("a channel a child starts plays on, also when the profile changes in some other way", async () => {
  twoPeople("Pier", { tmdbKey: "key" });
  const close = await begin();
  try {
    await open("Sam");
    await play(CHANNEL);
    assert.equal(plays(), CHANNEL.url);
    await limitSam("8642");
    await wait(60);
    assert.equal(plays(), CHANNEL.url);
  } finally {
    await close();
  }
});

test("in the Studio look the player stays whole when a channel's profile becomes a child's", async () => {
  twoPeople("Pier", { theme: { preset: "studio-dark" } });
  const { LoaderLayer } = await import("../src/views/player/loader-layer.tsx");
  const snap = { status: "playing", firstFrameReady: true, errorCode: null } as never;
  const nothing = () => {};
  const close = await begin(
    <LoaderLayer
      src={CHANNEL}
      snap={snap}
      isLocalSrc={false}
      forceShow={false}
      sourceFailed={false}
      onCancel={nothing}
      engineStats={null}
      onShowingChange={nothing}
      onRetry={nothing}
    />,
  );
  try {
    await act(async () => now.updateProfile("sam", { kid: null }));
    await open("Sam");
    await act(async () => void now.updateProfile("sam", { kid }));
    assert.equal(now.activeProfile?.kid?.age, 7);
  } finally {
    await close();
  }
});
