// Home's banner in the Studio look follows "Home hero audio", "Home hero shadow" and "Full hero banner".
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
      if (!native[name]) return name === "resolve_youtube_stream" ? Promise.reject(new Error("no")) : null;
      return native[name](args);
    },
    transformCallback: () => 0,
    metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
  },
});

const { createElement } = await import("react");
const { ProfilesProvider } = await import("../src/lib/profiles.tsx");
const { AuthProvider } = await import("../src/lib/auth.tsx");
const { TogetherProvider } = await import("../src/lib/together/provider.tsx");
const { ViewProvider } = await import("../src/lib/view.tsx");
const { StudioHero } = await import("../src/views/home/studio/studio-hero.tsx");
globalThis.fetch = window.fetch = (async () =>
  new Response("{}", { status: 404 })) as typeof fetch;

const wait = (ms: number) => act(() => new Promise((done) => setTimeout(done, ms)));
const slide = (id: number) => ({
  kind: "featured",
  key: `f:${id}`,
  slide: { meta: { id: `tmdb:movie:${id}`, type: "movie", name: "Made up 1", trailers: [{ source: "abcdefghijk", type: "Trailer" }] } },
});

async function hero(settings: Record<string, unknown>, page: string, check: () => Promise<void>) {
  const { unmount } = await renderElement(
    [ProfilesProvider, AuthProvider, TogetherProvider, ViewProvider].reduceRight(
      (inside, Provider) => createElement(Provider as never, null, inside),
      createElement(StudioHero, {
        slides: [slide(1), slide(2)],
        playTrailers: !!settings.heroTrailers,
        page,
      } as never),
    ),
    { "harbor.settings": { tmdbKey: "made-up", ...settings } },
  );
  try {
    await wait(50);
    await check();
  } finally {
    await unmount();
  }
}

const shade = () =>
  document.querySelector<HTMLElement>("[data-hero-shadow]")?.style.opacity ?? "none";

test("the shadow over Home's banner has the strength that was chosen, on Home only", async () => {
  await hero({ heroShadow: 100 }, "home", async () => assert.equal(shade(), "1"));
  await hero({ heroShadow: 35 }, "home", async () => assert.equal(shade(), "0.35"));
  await hero({ heroShadow: 0 }, "home", async () => assert.equal(shade(), "0"));
  await hero({ heroShadow: 0 }, "library", async () => assert.equal(shade(), "1"));
});

test("Home's banner has the height Movies has, whatever Full hero banner said before", async () => {
  const height = () => document.querySelector("[data-studio-hero]")!.className;
  for (const old of [{}, { heroFull: false }, { heroFull: true }])
    await hero(old, "home", async () => {
      assert.match(height(), /h-\[78vh\] min-h-\[640px\]/, JSON.stringify(old));
      assert.doesNotMatch(height(), /92vh|64vh/);
      assert.match(document.querySelector("[data-studio-hero] h2")!.className, /text-\[72px\]/);
    });
});

test("the Studio look's own Full hero banner makes Home's banner taller, and no other page's", async () => {
  const height = () => document.querySelector("[data-studio-hero]")!.className;
  let normal = "";
  await hero({ heroFullStudio: true }, "home", async () => assert.match(height(), /92vh/));
  await hero({ heroFullStudio: false }, "library", async () => void (normal = height()));
  await hero({ heroFullStudio: true }, "library", async () => assert.equal(height(), normal));
});

const video = () => document.querySelector("video");
const corner = () =>
  [...document.querySelectorAll<HTMLElement>("[data-studio-hero] > button")].map((el) =>
    el.getAttribute("aria-label"),
  );
const press = () =>
  act(async () => document.querySelector<HTMLElement>("[data-studio-hero] > button")!.click());
const audio = { heroTrailers: true, heroTrailerAudio: true };

test("a trailer in Home's banner is silent and goes round until its sound is on", async () => {
  await hero({ heroTrailers: true }, "home", async () => {
    await wait(3200);
    assert.equal(video()?.getAttribute("src"), TRAILER);
    assert.deepEqual([video()?.muted, video()?.loop, corner()], [true, true, []]);
  });
  await hero(audio, "library", async () => {
    await wait(3200);
    assert.deepEqual([video()?.muted, video()?.loop, corner()], [true, true, []]);
  });
});

test("with sound it plays once, can be muted, and is played again with the button", async () => {
  await hero(audio, "home", async () => {
    await wait(3200);
    assert.deepEqual([video()?.muted, video()?.loop, corner()], [false, false, ["Mute"]]);
    assert.equal(video()!.volume, 1);
    await press();
    assert.deepEqual([video()?.muted, corner()], [true, ["Unmute"]]);
    await press();
    await act(async () => void video()!.dispatchEvent(new Event("ended")));
    assert.deepEqual(corner(), ["Replay"]);
    const before = plays.length;
    await press();
    assert.deepEqual([corner(), plays.length > before, plays.at(-1)], [["Mute"], true, false]);
  });
});

test("the banner stays on the title whose trailer plays with sound, and turns without it", async () => {
  const real = window.setTimeout;
  let waits: number[] = [];
  window.setTimeout = ((run: () => void, ms = 0) => {
    waits.push(ms);
    return real(run, ms);
  }) as never;
  const turns = async (settings: Record<string, unknown>) => {
    waits = [];
    await hero(settings, "home", async () => {});
    return waits.some((ms) => ms >= 10_000 && ms <= 22_000);
  };
  try {
    assert.equal(await turns({ heroTrailers: true }), true);
    assert.equal(await turns(audio), false);
  } finally {
    window.setTimeout = real;
  }
});
