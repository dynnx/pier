// Sub or Dub never changes by itself: another source, server or a press on "Try another" that lacks
// what is heard says so, offers the other and leaves what plays alone.
import assert from "node:assert/strict";
import test, { after } from "node:test";
import { useState } from "react";
import { act, mount, open, twoPeople, wait } from "./helpers/two-people.tsx";
import type { PlayerSrc } from "../src/lib/view.tsx";

Object.assign(document.createElement("canvas").constructor.prototype, {
  getContext: () => ({ fillRect() {} }),
});
class Watcher {
  observe() {}
  unobserve() {}
  disconnect() {}
}
Object.assign(window.HTMLElement.prototype, { scrollIntoView() {} });
Object.assign(globalThis, { ResizeObserver: Watcher, IntersectionObserver: Watcher });
twoPeople("Pier");
globalThis.fetch = window.fetch = (async () => Response.json({}, { status: 404 })) as never;
const { SettingsProfileBridge } = await import("../src/lib/settings-profile-bridge.tsx");
const { AuthProvider } = await import("../src/lib/auth.tsx");
const { TogetherProvider } = await import("../src/lib/together/provider.tsx");
const { ViewProvider, useView } = await import("../src/lib/view.tsx");
const { EpisodePlace } = await import("../src/views/detail/anime-source/episode-place.tsx");
const { AudioTabs } = await import("../src/views/detail/anime-source/source-line.tsx");
const { markedVoice } = await import("../src/lib/voice-choice.ts");
const { setPickerCache, clearPickerCache } = await import("../src/lib/picker-cache.ts");
const { providerId, setChoicesSlot, setNowPlaying, SWAP_EVENT } = await import("../src/lib/anime-source.ts");
after(() => setTimeout(() => process.exit(), 100));

const SHOW = { id: "kitsu:990001", type: "series", name: "Kite Garden" };
const EPISODE = { season: 1, episode: 1, name: "One" };
type Voice = "sub" | "dub";
const stream = (from: "torrents" | "online", voice: Voice, n = 1) =>
  ({
    name: `Quiet ${voice === "dub" ? "Dub" : "Sub"} ${n}`,
    title: `Kite Garden 01 ${voice === "dub" ? "English Dub" : "English Sub"} ${n}`,
    addonId: `${from}-${n}`,
    addonName: `Quiet ${from} ${n}`,
    audioLanguages: voice === "dub" ? ["English"] : ["Japanese"],
    resolution: "1080p",
    cached: {},
    inLibrary: {},
    ...(from === "torrents"
      ? { infoHash: `${voice}${n}`.padEnd(40, "0"), fileIdx: 0 }
      : { url: `https://quiet.example/${voice}-${n}.m3u8` }),
  }) as never as Record<string, unknown> & { name: string };

let kind: (k: string) => void;
let server: (s: unknown) => void;
let chosen: (Voice | null)[] = [];
let heard: Voice[] = [];
let view: ReturnType<typeof useView>;
let swaps: string[] = [];
window.addEventListener(SWAP_EVENT, ((e: CustomEvent) => {
  if (!("back" in e.detail)) swaps.push(e.detail.name);
}) as never);

async function playing(now: ReturnType<typeof stream>, found: unknown[], start: Voice | null) {
  twoPeople("Pier", { tmdbKey: "key" });
  chosen = [];
  heard = [];
  swaps = [];
  clearPickerCache();
  const Page = () => {
    const [k, setK] = useState("all");
    const [pick, setPick] = useState<unknown>(null);
    const [audio, setAudio] = useState<Voice | null>(start);
    view = useView();
    kind = setK;
    server = setPick;
    const pickVoice = (v: Voice) => {
      chosen.push(v);
      setAudio(v);
    };
    return (
      <EpisodePlace
        kind={k as never}
        order={["torrents", "online"]}
        season="1"
        meta={SHOW as never}
        episodes={[{ id: 1, number: 1, title: "One" }] as never}
        playOf={() => EPISODE}
        audio={audio}
        pick={pick as never}
        onPick={setPick as never}
        onVoice={pickVoice}
        onHeard={(v) => heard.push(v)}
        voices={(p) => <AudioTabs value={markedVoice(p, audio)} dub onChange={pickVoice} />}
        filesOf={() => []}
        progressFor={() => ({ ratio: 0, watched: false })}
      />
    );
  };
  const close = await mount(
    <AuthProvider>
      <TogetherProvider>
        <ViewProvider>
          <SettingsProfileBridge />
          <Page />
        </ViewProvider>
      </TogetherProvider>
    </AuthProvider>,
  );
  await open("Alex");
  await act(async () => {
    setPickerCache(SHOW as never, EPISODE as never, { picker: { all: found }, rejected: [] } as never, "x");
    view.openPlayer({
      meta: SHOW,
      episode: EPISODE,
      url: "https://quiet.example/now.mkv",
      title: "One",
      streamRef: now,
      pageDocked: true,
    } as never as PlayerSrc);
    setNowPlaying(now as never);
  });
  await wait(50);
  return async () => {
    await act(async () => setNowPlaying(null));
    await close();
  };
}
const marked = () => document.querySelector('[role="tab"][aria-selected="true"]')?.getAttribute("data-id");
const says = () => document.querySelector("[data-lacks]")?.getAttribute("data-lacks") ?? null;
const offer = () =>
  act(async () => document.querySelector<HTMLElement>("[data-lacks] button")!.click());
const button = (words: string) =>
  [...document.querySelectorAll<HTMLElement>("button")].find((b) => b.textContent === words)!;

test("the mark is what is heard, not what was asked for", async () => {
  const sub = stream("torrents", "sub");
  const close = await playing(sub, [sub], "dub");
  assert.equal(marked(), "sub");
  await close();
});

test("another source without a dub: what plays goes on, and Sub is offered", async () => {
  const dub = stream("torrents", "dub");
  const close = await playing(dub, [dub, stream("online", "sub")], null);
  assert.deepEqual(heard, ["dub"]);
  await act(async () => kind("online"));
  assert.deepEqual(swaps, []);
  assert.equal(says(), "dub");
  assert.equal(marked(), "dub");
  await offer();
  assert.deepEqual(chosen, ["sub"], "remembered as this title's choice");
  assert.deepEqual(swaps, ["Quiet Sub 1"]);
  assert.equal(says(), null);
  await close();
});

test("another source that has it plays that one, also when it is not the first there", async () => {
  const dub = stream("torrents", "dub");
  const close = await playing(dub, [dub, stream("online", "sub"), stream("online", "dub", 2)], null);
  await act(async () => kind("online"));
  assert.deepEqual(swaps, ["Quiet Dub 2"]);
  assert.equal(says(), null);
  await close();
});

test("a chosen server with only the other voices is not taken by itself", async () => {
  const dub = stream("online", "dub");
  const other = stream("online", "sub", 2);
  const close = await playing(dub, [dub, other], "dub");
  await act(async () => server({ id: providerId(other as never), name: "Quiet online 2" }));
  assert.deepEqual(swaps, []);
  assert.equal(says(), "dub");
  await close();
});

test("Try another stays with the voices, then offers the others", async () => {
  const one = stream("online", "sub");
  const close = await playing(one, [one, stream("online", "dub", 2), stream("online", "sub", 3)], null);
  await act(async () => button("Try another").click());
  assert.deepEqual(swaps, ["Quiet Sub 3"]);
  await act(async () => button("Try another").click());
  assert.deepEqual(swaps, ["Quiet Sub 3"]);
  assert.equal(says(), "sub");
  await close();
});

test("in the player's own list of sources the page's choices are there, and change what plays", async () => {
  const sub = stream("torrents", "sub");
  const close = await playing(sub, [sub, stream("torrents", "dub", 2)], null);
  const list = document.body.appendChild(document.createElement("div"));
  await act(async () => setChoicesSlot(list));
  assert.equal(document.querySelectorAll("[data-playing-choices]").length, 1, "one, not two");
  await act(async () => list.querySelector<HTMLElement>('[data-id="dub"]')!.click());
  assert.deepEqual(swaps, ["Quiet Dub 2"]);
  assert.deepEqual(chosen, ["dub"], "remembered as this title's choice");
  await act(async () => setChoicesSlot(null));
  assert.equal(list.childElementCount, 0);
  assert.ok(document.querySelector("[data-episode-place] [data-playing-choices]"));
  list.remove();
  await close();
});

test("Dub is pressed: it changes when there is one, else it says so", async () => {
  const sub = stream("torrents", "sub");
  let close = await playing(sub, [sub, stream("torrents", "dub", 2)], null);
  await act(async () => document.querySelector<HTMLElement>('[data-id="dub"]')!.click());
  assert.deepEqual(swaps, ["Quiet Dub 2"]);
  await close();
  close = await playing(sub, [sub], null);
  await act(async () => document.querySelector<HTMLElement>('[data-id="dub"]')!.click());
  assert.deepEqual(swaps, []);
  assert.equal(says(), "dub");
  assert.equal(marked(), "sub");
  await close();
});
