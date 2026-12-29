import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
import type { ReactElement } from "react";

// Home on the TV had none of the rows picked for somebody that the computer has: what to watch
// after the last thing they finished, and two rows for the time of day.
type Fake = {
  asked: string[];
  found: number;
  reads: object[];
  moods: string[];
  wait?: Promise<void>;
};
const fake = ((globalThis as unknown as { picks: Fake }).picks = {
  asked: [],
  found: 8,
  reads: [],
  moods: [],
});
const FAKES: Record<string, string> = {
  "/src/lib/home-next-up.ts": `
    const film = (id) => ({ id, type: "movie", name: "After " + id });
    export const nextUp = async (thing) => {
      picks.asked.push(thing.name);
      await picks.wait;
      return { watch: Array.from({ length: picks.found }, (_, i) => film("tt9" + i)), reads: picks.reads };
    };
    export const showFinished = async () => false;`,
  "/src/lib/home-moods.ts": `
    const moods = [{ id: "a", title: "Good films for tonight", type: "movie" }, { id: "b", title: "For the whole family", type: "movie" }];
    export const homeMoment = () => ({ time: "evening", weekend: false, day: 1 });
    export const moodsFor = () => moods;
    export const loadMood = async (mood) => {
      picks.moods.push(mood.id);
      return Array.from({ length: 6 }, (_, i) => ({ id: "tt5" + mood.id + i, type: "movie", name: "Mood " + mood.id + i }));
    };`,
};
registerHooks({
  load: (url, context, next) => {
    const own = Object.keys(FAKES).find((path) => url.endsWith(path));
    return own ? { format: "module", shortCircuit: true, source: FAKES[own] } : next(url, context);
  },
});

const { mount, twoPeople, open, wait } = await import("./helpers/two-people.tsx");
const React = await import("react");
const { useBpPickRows, bpPickRowShown } =
  await import("../src/views/big-picture/use-bp-pick-rows.ts");
const { safeHomeRows } = await import("../src/views/big-picture/bp-home-rows.ts");
const people = await import("./helpers/two-people.tsx");
const { AuthProvider } = await import("../src/lib/auth.tsx");
const { ParentalProvider } = await import("../src/lib/parental.tsx");
const { AnilistProvider } = await import("../src/lib/anilist/provider.tsx");
const { savePlayback } = await import("../src/lib/playback-history.ts");
const { setMovieWatchedLocal } = await import("../src/lib/movie-watched.ts");

let rows: ReturnType<typeof useBpPickRows>;
let frames: string[] = [];
const cw: never[] = [];
const names = () => [...rows.values()].filter(bpPickRowShown).map((row) => row.name);
function Home({ on = true, hidden = [] as string[] }) {
  const layout = React.useMemo(() => safeHomeRows({ hidden }), [hidden.join()]);
  rows = useBpPickRows(on, cw, layout, true);
  frames.push(names().join("|"));
  return null;
}
const mountHome = (home: ReactElement) =>
  mount(
    <ParentalProvider>
      <AuthProvider>
        <AnilistProvider>{home}</AnilistProvider>
      </AuthProvider>
    </ParentalProvider>,
  );
const LATER = 1_700;
const FINISHED = "Because you finished Harbour Nights";
const start = (settings = {}) => {
  twoPeople("Pier", { uiLanguage: "en", ...settings });
  savePlayback("tt1000001", { title: "Harbour Nights", infoHash: "a".repeat(40) } as never);
  setMovieWatchedLocal("tt1000001", true);
  Object.assign(fake, { asked: [], moods: [], found: 8, reads: [], wait: undefined });
  frames = [];
};

test("the three rows come after what is on screen first, under the computer's keys", async () => {
  start();
  const stop = await mountHome(<Home />);
  await wait(300);
  assert.deepEqual([fake.asked, fake.moods, names()], [[], [], []]);
  await wait(LATER);
  assert.deepEqual([...rows.keys()], ["because-you-finished", "mood-now", "mood-more"]);
  assert.deepEqual(names(), [FINISHED, "Good films for tonight", "For the whole family"]);
  await stop();
});

test("coming back to Home the row is there at once, before it is looked up again", async () => {
  frames = [];
  const stop = await mountHome(<Home />);
  assert.ok(frames[0].startsWith(FINISHED), frames[0]);
  await wait(LATER);
  assert.ok(frames.every((frame) => frame.startsWith(FINISHED)));
  await stop();
});

test("a slow second look leaves the row where it is", async () => {
  let answer = () => {};
  fake.wait = new Promise((done) => (answer = done));
  frames = [];
  const stop = await mountHome(<Home />);
  for (let i = 0; i < 13; i++) await wait(500);
  assert.ok(frames.every((frame) => frame.startsWith(FINISHED)));
  fake.found = 0;
  answer();
  await wait(100);
  assert.ok(!names().includes(FINISHED), "an answer that there is nothing left does take it away");
  await stop();
});

test("a hidden row asks for nothing and leaves nothing behind", async () => {
  start();
  const stop = await mountHome(<Home hidden={["because-you-finished", "mood-more"]} />);
  await wait(LATER);
  assert.deepEqual([fake.asked, names().includes(FINISHED)], [[], false]);
  assert.equal(names().length, 1);
  await stop();
});

test("Continue Watching switched off takes what somebody finished with it, as on the computer", async () => {
  start();
  const stop = await mountHome(<Home hidden={["cw"]} />);
  await wait(LATER);
  assert.deepEqual(fake.asked, []);
  await stop();
});

test("a child has none of them, also right after a grown-up's Home", async () => {
  start();
  const stop = await mountHome(<Home />);
  await wait(LATER);
  assert.ok(names().includes(FINISHED));
  frames = [];
  await open("Sam");
  await wait(LATER);
  assert.equal(people.now.activeProfile?.name, "Sam");
  assert.equal(rows.size, 0);
  assert.equal(frames.at(-1), "");
  await stop();
});

test("too little to show leaves the row out, and the manga between the films comes along", async () => {
  start();
  fake.found = 2;
  let stop = await mountHome(<Home hidden={["mood-now", "mood-more"]} />);
  await wait(LATER);
  assert.deepEqual(names(), []);
  await stop();
  start();
  fake.reads = [{ kind: "manga", id: "al::77", name: "Lantern Sea" }];
  stop = await mountHome(<Home hidden={["mood-now", "mood-more"]} />);
  await wait(LATER);
  assert.deepEqual(
    rows.get("because-you-finished")?.reads?.map(({ id }) => id),
    ["al::77"],
  );
  await stop();
});
