import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
import { act, mount, twoPeople, wait } from "./helpers/two-people.tsx";

const DAY = 86_400_000;
type Episode = Record<string, unknown> & { season: number; episode: number };
/** What the stand-ins below answer. Everything else in these tests is the app's own code. */
const outside = {
  simkl: null as Map<string, Set<string>> | null,
  entries: [] as Array<{ id: string; episodes: Episode[] }>,
  account: async (): Promise<unknown> => null,
};
Object.assign(globalThis, { recapOutside: outside });

const off = (name: string) => `export const ${name} = () => ({ isConnected: false });`;
const instead: Record<string, string> = {
  "@/lib/trakt/provider": off("useTrakt"),
  "@/lib/publicmetadb/provider": off("usePublicMetaDb"),
  "@/lib/anilist/provider": off("useAnilist"),
  "@/lib/mal/provider": off("useMal"),
  "@/lib/simkl/provider": `export const useSimkl = () => ({ isConnected: !!recapOutside.simkl });`,
  "@/lib/simkl/list-status": `export * from "@/lib/simkl/list-status";
    export const loadSimklWatchedMap = async () => recapOutside.simkl;`,
  "@/lib/providers/anime-mapping": `export * from "@/lib/providers/anime-mapping";
    export const kitsuToMal = async () => null;`,
  "@/lib/recap/load": `export * from "@/lib/recap/load";
    export const loadRecap = async () => recapOutside.entries;`,
  "@/lib/stremio": `export * from "@/lib/stremio";
    export const libraryGetOne = () => recapOutside.account();`,
};
registerHooks({
  resolve: (what, context, next) =>
    what in instead && !context.parentURL?.startsWith("data:")
      ? {
          url: `data:text/javascript,${encodeURIComponent(instead[what])}`,
          format: "module",
          shortCircuit: true,
        }
      : next(what, context),
});
const { RecapOffer } = await import("../src/views/player/recap-offer.tsx");
const { useRecap } = await import("../src/components/recap/use-recap.ts");
const { setManualWatchedMany, resetManualWatchedCache } =
  await import("../src/lib/manual-watched.ts");
const { saveNuvioState, loadNuvioState } = await import("../src/lib/nuvio/nuvio-client.ts");
const { getWatchProgressKey } = await import("../src/lib/nuvio/nuvio-sync.ts");
const { useState } = await import("react");

const episodes = (n: number, more: (e: number) => object = () => ({})): Episode[] =>
  Array.from({ length: n }, (_, i) => ({
    season: 1,
    episode: i + 1,
    name: `Name ${i + 1}`,
    overview: `Story of ${i + 1}.`,
    ...more(i + 1),
  }));

function start(kept: "Pier" | "Nuvio" = "Pier") {
  twoPeople(kept);
  resetManualWatchedCache();
  outside.simkl = null;
  outside.entries = [];
  outside.account = async () => null;
}

/** Ticked on this device, that many days ago. */
function tick(id: string, list: number[], daysAgo: number) {
  const now = Date.now;
  Date.now = () => now() - daysAgo * DAY;
  try {
    setManualWatchedMany(
      id,
      list.map((episode) => ({ season: 1, episode })),
      true,
    );
  } finally {
    Date.now = now;
  }
}

type Offer = Parameters<typeof RecapOffer>[0];

/** The player with one episode in it; `set` changes what it hands to the card. */
async function player(id: string, episode: number, more: Partial<Offer> = {}) {
  const calls: string[] = [];
  const src = (number: number) =>
    ({
      url: "https://films.example/a.mkv",
      meta: { id, type: "series", name: "A show" },
      episode: { season: 1, episode: number },
    }) as unknown as Offer["src"];
  let change: (more: Partial<Offer>) => void = () => {};
  const bridge = {
    pause: () => void calls.push("pause"),
    play: async () => void calls.push("play"),
  };
  const first = {
    src: src(episode),
    imdbId: null,
    authKey: null,
    playing: true,
    paused: false,
    blocked: false,
    bridgeRef: { current: bridge },
    ...more,
  } as unknown as Offer;
  function Player() {
    const [props, setProps] = useState(first);
    change = (next) => setProps((old) => ({ ...old, ...next }));
    return <RecapOffer {...props} />;
  }
  const close = await mount(<Player />);
  await wait();
  const set = async (next: Partial<Offer>) => {
    await act(async () => change(next));
    await wait();
  };
  return { calls, set, close, go: (number: number) => set({ src: src(number) }) };
}

// Their words, or null: a failed comparison of the elements themselves would print the whole page.
const words = (what: string) => document.querySelector(what)?.textContent ?? null;
const card = () => words("[data-recap-offer]");
const recapWindow = () => words('[role="dialog"]');
const press = (word: string) =>
  act(async () => {
    const one = [...document.querySelectorAll("button")].find(
      (button) => button.textContent!.trim() === word,
    );
    assert.ok(one, `no button ${word}`);
    one.click();
  });
/** Whether a key gets to the player's own shortcuts. */
function keyArrives(key: string): boolean {
  let arrived = false;
  const hear = () => (arrived = true);
  window.addEventListener("keydown", hear);
  document.body.dispatchEvent(new window.KeyboardEvent("keydown", { key, bubbles: true }));
  window.removeEventListener("keydown", hear);
  return arrived;
}

/** What the page of an anime's second season tells. */
async function pageOfSeasonTwo() {
  outside.entries = [
    {
      id: "kitsu:2",
      episodes: episodes(24, (e) => ({ imdbId: "tt1", imdbSeason: 2, imdbEpisode: e })),
    },
  ];
  let told: ReturnType<typeof useRecap>["recap"] = null;
  let settled = false;
  const meta = { id: "kitsu:2", type: "series", name: "A show" } as never;
  function Page() {
    const answer = useRecap({
      meta,
      id: "kitsu:2",
      imdbId: "tt1",
      authKey: null,
      going: null,
      strict: false,
      enabled: true,
    });
    told = answer.recap;
    settled = answer.settled;
    return null;
  }
  const close = await mount(<Page />);
  await wait(60);
  await close();
  assert.ok(settled);
  return told as ReturnType<typeof useRecap>["recap"];
}
const twelve = Array.from({ length: 12 }, (_, i) => i + 1);

test("Simkl: season 1 seen says nothing of season 2, and its own episodes count", async () => {
  start();
  outside.simkl = new Map([["tt1", new Set(twelve.map((e) => `1:${e}`))]]);
  assert.equal(await pageOfSeasonTwo(), null);
  outside.simkl.get("tt1")!.add("2:1").add("2:2");
  const recap = await pageOfSeasonTwo();
  assert.deepEqual([recap?.upTo.season, recap?.upTo.episode], [2, 2]);
  assert.ok(!JSON.stringify(recap).includes("Story of 3."));
});

test("Nuvio: season 1 seen says nothing of season 2", async () => {
  start("Nuvio");
  saveNuvioState({
    ...loadNuvioState(),
    session: { access_token: "test", user: { id: "me" } },
  } as never);
  const seen = (content_id: string, list: number[]) =>
    list.map((episode) => ({
      content_id,
      season: 1,
      episode,
      progress_seconds: 100,
      duration_seconds: 100,
    }));
  const keep = (list: object[]) =>
    localStorage.setItem(getWatchProgressKey(1), JSON.stringify(list));
  keep(seen("tt1", twelve));
  assert.equal(await pageOfSeasonTwo(), null);
  keep([...seen("tt1", twelve), ...seen("kitsu:2", [1, 2])]);
  assert.equal((await pageOfSeasonTwo())?.upTo.episode, 2);
});

test("another question over the open recap: it goes for good, and the keys work again", async () => {
  start();
  outside.entries = [{ id: "tt31", episodes: episodes(10) }];
  tick("tt31", [1, 2, 3], 60);
  const { calls, set, close } = await player("tt31", 4);
  try {
    await press("Catch me up");
    assert.ok(recapWindow());
    await set({ playing: false, paused: true });
    assert.equal(keyArrives(" "), false);
    await set({ blocked: true });
    assert.equal(recapWindow(), null);
    assert.ok(keyArrives(" ") && keyArrives("ArrowRight"));
    await set({ blocked: false, playing: true, paused: false });
    assert.equal(recapWindow(), null);
    assert.equal(card(), null);
    assert.ok(keyArrives(" "));
    assert.deepEqual(calls, ["pause"]);
  } finally {
    await close();
  }
});

test("the next episode of the same evening is not a return after a long time", async () => {
  start();
  outside.entries = [{ id: "tt41", episodes: episodes(10) }];
  // Only half of episode 1 was seen back then, so it starts without a card.
  const { saveResumeMs } = await import("../src/lib/resume.ts");
  saveResumeMs("tt41", 60_000, 1, 1, undefined, 0.4, undefined, undefined, Date.now() - 60 * DAY);
  const { go, close } = await player("tt41", 1);
  try {
    assert.equal(card(), null);
    saveResumeMs("tt41", 1_400_000, 1, 1, undefined, 0.98);
    tick("tt41", [1], 0);
    await go(2);
    assert.equal(card(), null);
  } finally {
    await close();
  }
});

test("a video that is still loading does not start behind the recap", async () => {
  start();
  outside.entries = [{ id: "tt71", episodes: episodes(10) }];
  tick("tt71", [1, 2, 3], 60);
  const { calls, set, close } = await player("tt71", 4);
  try {
    await set({ playing: false, paused: false });
    await press("Catch me up");
    assert.deepEqual(calls, ["pause"]);
    await act(async () => document.querySelector<HTMLElement>('[aria-label="Close"]')!.click());
    await wait(250);
    assert.equal(recapWindow(), null);
    assert.deepEqual(calls, ["pause", "play"]);
  } finally {
    await close();
  }
});

test("paused before: closing leaves it paused, Keep watching plays", async () => {
  for (const [id, word] of [
    ["tt81", "Keep watching"],
    ["tt82", ""],
  ]) {
    start();
    outside.entries = [{ id, episodes: episodes(10) }];
    tick(id, [1, 2, 3], 60);
    const { calls, set, close } = await player(id, 4);
    try {
      await set({ playing: false, paused: true });
      await press("Catch me up");
      if (word) await press(word);
      else
        await act(async () => document.querySelector<HTMLElement>('[aria-label="Close"]')!.click());
      await wait(250);
      assert.equal(recapWindow(), null);
      assert.equal(calls.includes("play"), !!word);
    } finally {
      await close();
    }
  }
});

test("the account saw the show played yesterday elsewhere: no card", async () => {
  for (const [id, daysAgo] of [
    ["tt91", 1],
    ["tt92", 50],
  ] as const) {
    start();
    outside.entries = [{ id, episodes: episodes(10) }];
    tick(id, [1, 2, 3], 60);
    const waiting: Array<(item: unknown) => void> = [];
    outside.account = () => new Promise((done) => void waiting.push(done));
    const { close } = await player(id, 4, { authKey: "test" });
    try {
      assert.equal(card(), null, "it waits for the account");
      const lastWatched = new Date(Date.now() - daysAgo * DAY).toISOString();
      await act(async () => waiting.forEach((done) => done({ state: { lastWatched } })));
      await wait();
      assert.equal(!!card(), daysAgo > 30);
    } finally {
      await close();
    }
  }
});

test("going on right after an episode far ahead: that one was really seen", async () => {
  start();
  outside.entries = [{ id: "tt95", episodes: episodes(30) }];
  tick("tt95", [1, 2, 20], 60);
  const { close } = await player("tt95", 21);
  try {
    assert.match(document.querySelector("[data-recap-offer]")?.textContent ?? "", /E20/);
  } finally {
    await close();
  }
});
