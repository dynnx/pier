// "Auto-play trailer on detail pages" and "Start trailers with audio" work on the Studio look's title pages.
import assert from "node:assert/strict";
import test from "node:test";
import { act, renderElement } from "./helpers/picker-dom.tsx";

const TRAILER = "https://videos.invalid/made-up.mp4";
globalThis.IntersectionObserver = window.IntersectionObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as never;
const plays: boolean[] = [];
const media = window.HTMLMediaElement.prototype;
Object.defineProperty(media, "readyState", { get: () => 4, configurable: true });
media.play = async function (this: HTMLMediaElement) {
  plays.push(this.muted);
};
media.pause = () => {};
media.load = () => {};

const native: Record<string, (args: Record<string, string>) => unknown> = {
  inspect_trailer_video: ({ videoId }) => ({ id: videoId, title: "Made up 1 Official Trailer" }),
  fetch_trailer: () => ({ file_path: "", stream_url: TRAILER }),
};
Object.assign(window, {
  __TAURI_INTERNALS__: {
    invoke: async (name: string, args: Record<string, string>) => {
      if (!native[name])
        return name === "resolve_youtube_stream" ? Promise.reject(new Error("no")) : null;
      return native[name](args);
    },
    transformCallback: () => 0,
    metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
  },
});

const { createElement } = await import("react");
const { StudioTitleHero } = await import("../src/views/detail/studio/studio-title-hero.tsx");
const { FullTitleHero } = await import("../src/views/detail/studio/full-title-hero.tsx");
const { ProfilesProvider } = await import("../src/lib/profiles.tsx");
globalThis.fetch = window.fetch = (async () => new Response("{}", { status: 404 })) as typeof fetch;

const wait = (ms: number) => act(() => new Promise((done) => setTimeout(done, ms)));
const ids = ["abcdefghijk"];
const picture = "https://pictures.invalid/wide.jpg";
const title = { title: "Made up 1", loading: false, facts: [], actions: null, menu: [] };
const pages = {
  "pop-out": [StudioTitleHero, { ...title, backdrop: picture, pills: null }],
  "full screen": [FullTitleHero, { ...title, wide: [picture], row: false }],
} as const;

for (const [name, [Hero, props]] of Object.entries(pages)) {
  const show = async (trailer: unknown, settings: object, check: () => Promise<void> | void) => {
    const { unmount } = await renderElement(
      createElement(
        ProfilesProvider,
        null,
        createElement(Hero as never, { ...props, trailer } as never),
      ),
      { "harbor.settings": settings },
    );
    try {
      await wait(400);
      await act(async () => void video()?.dispatchEvent(new Event("canplay")));
      await check();
    } finally {
      await unmount();
    }
  };
  const video = () => document.querySelector<HTMLVideoElement>("[class*='studio-'] video");
  const button = () => document.querySelector<HTMLElement>('button[aria-label$="trailer"]');

  test(`${name}: a trailer plays in the picture, silent, and its button turns the sound on`, async () => {
    await show({ candidateIds: ids, paused: false }, {}, async () => {
      assert.equal(video()?.getAttribute("src"), TRAILER);
      assert.equal(video()!.muted, true);
      assert.equal(button()!.closest("[aria-hidden='true']"), null, "the pointer can reach it");
      await act(async () => button()!.click());
      assert.equal(video()!.muted, false);
    });
  });
  test(`${name}: with "Start trailers with audio" it begins with sound`, async () => {
    await show({ candidateIds: ids, paused: false }, { detailTrailerAudio: true }, () =>
      assert.equal(video()!.muted, false),
    );
  });
  test(`${name}: nothing plays when the setting is off`, async () => {
    await show(undefined, {}, () => assert.equal(video(), null));
  });
}

test("full screen: a title with nothing but a poster plays its trailer too", async () => {
  const { unmount } = await renderElement(
    createElement(
      ProfilesProvider,
      null,
      createElement(FullTitleHero, {
        ...title,
        wide: [],
        poster: "https://pictures.invalid/poster.jpg",
        row: false,
        trailer: { candidateIds: ids, paused: false },
      } as never),
    ),
    { "harbor.settings": {} },
  );
  await wait(400);
  assert.ok(document.querySelector("[class*='studio-'] video"));
  await unmount();
});
