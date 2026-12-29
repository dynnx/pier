// BUG 993: a title from an anime list is saved with only its poster, and Home's banner stretched
// that small upright picture (230 pixels wide) over the whole window.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test, { beforeEach } from "node:test";
import { act, renderElement } from "./helpers/picker-dom.tsx";

const { createElement } = await import("react");
const { AuthProvider } = await import("../src/lib/auth.tsx");
const { TogetherProvider } = await import("../src/lib/together/provider.tsx");
const { ViewProvider } = await import("../src/lib/view.tsx");
const { StudioHero } = await import("../src/views/home/studio/studio-hero.tsx");
const artOnDisk = readFileSync("public/anime-hero-art.json", "utf8");

const POSTER =
  "https://s4.anilist.co/file/anilistcdn/media/anime/cover/medium/bx97940-fyh8o7gNbha0.png";
const STRIP = "https://s4.anilist.co/file/anilistcdn/media/anime/banner/97940-1URQdQ4U1a0b.jpg";
const WIDE = "https://assets.fanart.tv/fanart/black-clover-5adca073eeb21.jpg";
const TMDB = "https://image.tmdb.org/t/p/w780/wide.jpg";

globalThis.IntersectionObserver = window.IntersectionObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as never;
let screen: [number, number] = [1280, 1];
let conn: object | undefined;
beforeEach(() => {
  screen = [1280, 1];
  conn = undefined;
  Object.defineProperty(globalThis.navigator, "connection", {
    get: () => conn,
    configurable: true,
  });
});
globalThis.fetch = window.fetch = (async (input: string | URL | Request) => {
  const url = String(input instanceof Request ? input.url : input);
  if (url === "/anime-hero-art.json") return new Response(artOnDisk);
  throw new TypeError("Failed to fetch");
}) as typeof fetch;

let made = 0;
async function banner(
  saved: { _id: string; background?: string; poster?: string; type?: string },
  check: () => void | Promise<void>,
) {
  Object.assign(window, { innerWidth: screen[0] });
  Object.assign(globalThis, { devicePixelRatio: screen[1] });
  const item = { name: "A show", type: "series", poster: POSTER, state: {}, ...saved };
  const slide = { kind: "cw", key: `cw:${(made += 1)}`, item };
  const { unmount } = await renderElement(
    createElement(
      AuthProvider,
      null,
      createElement(
        TogetherProvider,
        null,
        createElement(
          ViewProvider,
          null,
          createElement(StudioHero, { slides: [slide], playTrailers: false } as never),
        ),
      ),
    ),
  );
  try {
    await act(() => new Promise((done) => setTimeout(done, 400)));
    await check();
  } finally {
    await unmount();
  }
}

const loaded = (img: HTMLImageElement, width: number, height: number) =>
  act(async () => {
    Object.defineProperty(img, "naturalWidth", { value: width, configurable: true });
    Object.defineProperty(img, "naturalHeight", { value: height, configurable: true });
    img.dispatchEvent(new Event("load"));
  });
const fails = (img: HTMLImageElement) => act(() => void img.dispatchEvent(new Event("error")));
/** What can be seen: soft, sharp, or a picture stretched before it is known to be wide enough. */
const seen = () =>
  [...document.querySelectorAll<HTMLImageElement>("img.shm-hero-art")]
    .filter((img) => !img.classList.contains("opacity-0"))
    .map((img) => `${img.classList.contains("blur-2xl") ? "soft" : "sharp"} ${img.src}`);
/** The picture the banner is still waiting for. */
const coming = () => {
  const list = [...document.querySelectorAll<HTMLImageElement>("img.shm-hero-art")];
  return list.find((img) => img.classList.contains("opacity-0")) ?? list[0];
};
const WINDOW = [1920, 1080] as const;
const UPRIGHT = [230, 325] as const;
const STILL = "https://example.test/still.jpg";
const at = (size: string) => `https://image.tmdb.org/t/p/${size}/wide.jpg`;

for (const id of ["mal:34572", "anilist:97940", "kitsu:13209"])
  test(`${id}, saved with only a poster, gets its wide picture`, () =>
    banner({ _id: id }, async () => {
      assert.equal(coming().src, WIDE);
      await loaded(coming(), ...WINDOW);
      assert.deepEqual(seen(), [`sharp ${WIDE}`]);
    }));

test("on a slow connection the poster stays soft until the wide picture is there", () =>
  banner({ _id: "mal:34572" }, async () => {
    assert.deepEqual(seen(), [`soft ${POSTER}`]);
    await loaded(coming(), ...WINDOW);
    assert.deepEqual(seen(), [`sharp ${WIDE}`]);
  }));

test("a thin strip gives way to a real wide picture", () =>
  banner({ _id: "mal:34572", background: STRIP }, () => assert.equal(coming().src, WIDE)));

test("a show with an IMDb number and only a poster gets the wide picture of that number", () =>
  banner({ _id: "tt7441658" }, () =>
    assert.equal(coming().src, "https://images.metahub.space/background/large/tt7441658/img"),
  ));

test("only a poster exists: a soft wash, never a stretched picture", () =>
  banner({ _id: "mal:999999999" }, async () => {
    await loaded(coming(), ...UPRIGHT);
    assert.deepEqual(seen(), [`soft ${POSTER}`]);
  }));

test("a wide picture saved as both poster and background is sharp", () =>
  banner({ _id: "tmdb:tv:77", poster: STILL, background: STILL }, async () => {
    await loaded(coming(), ...WINDOW);
    assert.deepEqual(seen(), [`sharp ${STILL}`]);
  }));

test("a wide poster with nothing else beside it is sharp", () =>
  banner({ _id: "local:film", type: "movie", poster: STILL }, async () => {
    await loaded(coming(), ...WINDOW);
    assert.deepEqual(seen(), [`sharp ${STILL}`]);
  }));

test("an upright picture saved as both poster and background is soft", () =>
  banner({ _id: "tmdb:tv:78", poster: STILL, background: STILL }, async () => {
    await loaded(coming(), 1000, 1500);
    assert.deepEqual(seen(), [`soft ${STILL}`]);
  }));

test("a wide picture that turns out small is left out", () =>
  banner({ _id: "tmdb:tv:1", background: STILL }, async () => {
    assert.equal(coming().src, STILL);
    await loaded(coming(), 300, 169);
    await loaded(coming(), ...UPRIGHT);
    assert.deepEqual(seen(), [`soft ${POSTER}`]);
  }));

test("a small picture without a poster is a soft wash", () =>
  banner({ _id: "tmdb:tv:1", poster: undefined, background: STILL }, async () => {
    await loaded(coming(), 300, 169);
    assert.deepEqual(seen(), [`soft ${STILL}`]);
  }));

test("a wide picture that does not load gives way to the poster", () =>
  banner({ _id: "tmdb:tv:2", background: STILL }, async () => {
    await fails(coming());
    await loaded(coming(), ...UPRIGHT);
    assert.deepEqual(seen(), [`soft ${POSTER}`]);
  }));

test("when nothing loads there is no broken picture", () =>
  banner({ _id: "tmdb:tv:2", background: STILL }, async () => {
    await fails(coming());
    await fails(coming());
    assert.deepEqual(seen(), []);
  }));

for (const [width, ratio, size] of [
  [1000, 1, "w1280"],
  [1280, 1.25, "w1920"],
  [1920, 1, "w1920"],
  [2000, 1, "original"],
  [1707, 1.5, "original"],
] as const)
  test(`a ${width} wide window at ${ratio * 100}% asks for ${size}`, () => {
    screen = [width, ratio];
    return banner({ _id: "tmdb:tv:3", background: TMDB }, () =>
      assert.equal(coming().src, at(size)),
    );
  });

test("when the biggest TMDB size fails, the next one is tried before the poster", () => {
  screen = [2560, 1];
  return banner({ _id: "tmdb:tv:3", background: TMDB }, async () => {
    assert.equal(coming().src, at("original"));
    await fails(coming());
    assert.equal(coming().src, at("w1280"));
    await loaded(coming(), 1280, 720);
    assert.deepEqual(seen(), [`sharp ${at("w1280")}`]);
  });
});

for (const slow of [{ saveData: true }, { effectiveType: "3g" }])
  test(`a wide window with ${JSON.stringify(slow)} keeps the small download`, () => {
    screen = [2560, 1];
    conn = slow;
    return banner({ _id: "tmdb:tv:3", background: TMDB }, () =>
      assert.equal(coming().src, at("w1280")),
    );
  });

test("a window made wider asks for the bigger picture and keeps the old one until then", () =>
  banner({ _id: "tmdb:tv:3", background: TMDB }, async () => {
    await loaded(coming(), 1280, 720);
    await act(() => {
      Object.assign(window, { innerWidth: 2560 });
      window.dispatchEvent(new Event("resize"));
    });
    assert.deepEqual(seen(), [`sharp ${at("w1280")}`]);
    assert.equal(coming().src, at("original"));
    await loaded(coming(), 3840, 2160);
    assert.deepEqual(seen(), [`sharp ${at("original")}`]);
  }));
