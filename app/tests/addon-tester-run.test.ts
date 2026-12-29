import assert from "node:assert/strict";
import test from "node:test";
import { runTest, type Probe } from "../src/lib/addons-store/tester/run.ts";
import {
  ANIME,
  BOOKS,
  CLASSICS,
  COMICS,
  FILMS,
  idsOf,
  inTurn,
  MANGA,
  OPEN_BOOKS,
  SERIES,
  SITE_WORDS,
  WEB_NOVELS,
  type TestTitle,
} from "../src/lib/addons-store/tester/titles.ts";
import { TestFailure, type TestAnswer } from "../src/lib/addons-store/tester/model.ts";
import { isAdultText } from "../src/lib/addons-store/adult-filter.ts";

const titles = (n: number): TestTitle[] =>
  Array.from({ length: n }, (_, i) => ({ kind: "anime", title: `T${i}` }));
const some = (count: number, extra: Partial<TestAnswer> = {}): TestAnswer => ({
  count,
  unit: "streams",
  ...extra,
});
const probe = (ask: Probe["ask"], more: Partial<Probe> = {}): Probe => ({
  titles: titles(10),
  lanes: 1,
  here: () => true,
  ask,
  ...more,
});
const run = (one: Probe, more: Partial<Parameters<typeof runTest>[1]> = {}) =>
  runTest(one, { signal: new AbortController().signal, connected: async () => true, ...more });
const numberOf = (title: TestTitle) => Number(title.title.slice(1));

test("nine of ten found is good, and every title says what it had", async () => {
  const seen: number[] = [];
  const got = await run(
    probe(async (title) => some(numberOf(title) === 3 ? 0 : 4, { best: "1080p", dub: true })),
    { onTitle: (done) => seen.push(done.length) },
  );
  assert.equal(got.end, "done");
  if (got.end !== "done") return;
  assert.equal(got.result.verdict, "good");
  assert.equal(got.result.titles.length, 10);
  assert.equal(got.result.titles.filter((one) => one.found).length, 9);
  assert.equal(got.result.titles[3]!.found, false);
  assert.equal(got.result.titles[3]!.why, undefined);
  assert.equal(got.result.titles[0]!.best, "1080p");
  assert.deepEqual(seen, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
});

test("half is okay, a little is weak, nothing does not work", async () => {
  const verdict = async (upTo: number) => {
    const got = await run(probe(async (title) => some(numberOf(title) < upTo ? 1 : 0)));
    assert.equal(got.end, "done");
    return got.end === "done" ? [got.result.verdict, got.result.why] : null;
  };
  assert.deepEqual(await verdict(5), ["okay", undefined]);
  assert.deepEqual(await verdict(1), ["weak", undefined]);
  assert.deepEqual(await verdict(0), ["none", "empty"]);
});

test("one that finds everything but takes long is only okay", async () => {
  let now = 0;
  const got = await run(
    probe(
      async () => {
        now += 11_000;
        return some(3);
      },
      { titles: titles(5) },
    ),
    { now: () => now },
  );
  assert.ok(got.end === "done");
  assert.equal(got.result.verdict, "okay");
  assert.equal(got.result.why, "slow");
});

test("a title that never answers is given up on, and three in a row end the test", async () => {
  const asked: string[] = [];
  const got = await run(
    probe((title) => {
      asked.push(title.title);
      return new Promise(() => {});
    }),
    { limits: { title: 15, total: 5_000 } },
  );
  assert.ok(got.end === "done");
  assert.deepEqual(asked, ["T0", "T1", "T2"]);
  assert.equal(got.result.verdict, "none");
  assert.equal(got.result.why, "slow");
  assert.equal(got.result.stopped, "refused");
  assert.equal(got.result.left, 7);
});

test("the time for a whole test ends it, and an unfinished title is not held against the add-on", async () => {
  const got = await run(
    probe(async (title, signal) => {
      if (numberOf(title) < 2) return some(2);
      await new Promise((_, no) => signal.addEventListener("abort", () => no(signal.reason)));
      return some(0);
    }),
    { limits: { title: 5_000, total: 60 } },
  );
  assert.ok(got.end === "done");
  assert.equal(got.result.titles.length, 2);
  assert.equal(got.result.left, 8);
  assert.equal(got.result.stopped, "time");
  assert.equal(got.result.verdict, "good");
});

test("a site that asks for a break is left alone at once", async () => {
  let asked = 0;
  const got = await run(
    probe(async () => {
      if (++asked === 3) throw new TestFailure("busy");
      return some(1);
    }),
  );
  assert.equal(asked, 3);
  assert.ok(got.end === "done");
  assert.equal(got.result.stopped, "refused");
  assert.equal(got.result.why, "busy");
  assert.equal(got.result.left, 7);
});

test("a site that refuses is asked twice and no more", async () => {
  let asked = 0;
  const got = await run(
    probe(async () => {
      asked++;
      throw new TestFailure("blocked");
    }),
  );
  assert.equal(asked, 2);
  assert.ok(got.end === "done" && got.result.verdict === "none" && got.result.why === "blocked");
});

test("one that needs a key says so and is not called broken", async () => {
  let asked = 0;
  const got = await run(
    probe(async () => {
      asked++;
      throw new TestFailure("key");
    }),
  );
  assert.equal(asked, 1);
  assert.ok(got.end === "done");
  assert.equal(got.result.verdict, "key");
  assert.deepEqual(got.result.titles, []);
});

test("without a connection the add-on gets no verdict", async () => {
  let asked = 0;
  const dead = probe(async () => {
    asked++;
    throw new TestFailure("down");
  });
  assert.equal((await run(dead, { offline: () => true })).end, "offline");
  assert.equal(asked, 0);
  assert.equal((await run(dead, { connected: async () => false })).end, "offline");
  const got = await run(dead);
  assert.ok(got.end === "done" && got.result.verdict === "none" && got.result.why === "down");
});

test("one on this network is tested without the internet too", async () => {
  const got = await run(probe(async () => some(1), { local: true }), {
    offline: () => true,
    connected: async () => false,
  });
  assert.ok(got.end === "done" && got.result.verdict === "good");
});

test("turned off or removed in the middle leaves no result", async () => {
  let on = true;
  let asked = 0;
  const got = await run(
    probe(
      async () => {
        if (++asked === 2) on = false;
        return some(1);
      },
      { here: () => on },
    ),
  );
  assert.equal(got.end, "gone");
  assert.equal(asked, 2);
});

test("stopping it leaves no result and asks for nothing more", async () => {
  const stop = new AbortController();
  let asked = 0;
  const got = await run(
    probe(async () => {
      if (++asked === 2) stop.abort();
      return some(1);
    }),
    { signal: stop.signal },
  );
  assert.equal(got.end, "stopped");
  assert.equal(asked, 2);
});

test("an answer of the wrong shape is told apart from finding nothing", async () => {
  const got = await run(
    probe(async () => {
      throw new TypeError("x.filter is not a function");
    }),
  );
  assert.ok(got.end === "done" && got.result.verdict === "none");
  assert.equal(got.result.why, "failed");
  const shaped = await run(
    probe(async () => {
      throw new TestFailure("changed");
    }),
  );
  assert.ok(shaped.end === "done" && shaped.result.why === "changed");
});

test("nothing it can be tried on is no fault of its own", async () => {
  const got = await run(probe(async () => some(1), { titles: [], unsupported: true }));
  assert.ok(got.end === "done" && got.result.verdict === "unsupported");
});

test("its own channels are asked for first and then tried", async () => {
  const got = await run(
    probe(async (title) => some(title.title === "Two" ? 0 : 1), {
      titles: [],
      own: async () => ["One", "Two", "Three", "Four"].map((title) => ({ kind: "live", title })),
    }),
  );
  assert.ok(got.end === "done");
  assert.deepEqual(
    got.result.titles.map((one) => one.found),
    [true, false, true, true],
  );
});

test("the size of its lists comes along and its failure harms nothing", async () => {
  const size = { lists: 12, counted: 8, titles: 640 };
  const got = await run(probe(async () => some(1), { size: async () => size }));
  assert.ok(got.end === "done");
  assert.deepEqual(got.result.catalog, size);
  const broken = await run(
    probe(async () => some(1), {
      size: async () => {
        throw new Error("no");
      },
    }),
  );
  assert.ok(broken.end === "done" && broken.result.catalog === undefined);
});

test("the test titles are many, different and nothing for adults only", () => {
  assert.equal(ANIME.length, 10);
  assert.ok(ANIME.some((one) => one.film));
  assert.ok(FILMS.length >= 8 && SERIES.length >= 8 && MANGA.length >= 10);
  for (const list of [ANIME, FILMS, SERIES, MANGA, COMICS, CLASSICS, OPEN_BOOKS, WEB_NOVELS, BOOKS, SITE_WORDS]) {
    assert.equal(new Set(list.map((one) => one.title)).size, list.length);
    for (const one of list) assert.equal(isAdultText(one.title), false, one.title);
  }
});

test("a title is known by every id an add-on may ask for", () => {
  assert.deepEqual(idsOf(ANIME[0]!), [
    "kitsu:46474:1",
    "mal:52991:1",
    "anilist:154587:1",
    "anidb:17617:1",
    "tt22248376:1:1",
    "tmdb:209867:1:1",
  ]);
  assert.deepEqual(idsOf(FILMS[0]!), ["tt15239678", "tmdb:693134"]);
  assert.deepEqual(inTurn([[1, 2, 3], ["a"]] as never), [1, "a", 2, 3]);
});
