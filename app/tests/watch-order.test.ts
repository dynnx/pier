// The right order to watch a series in: by release, by story only where the data really gives it, with what was seen.
import assert from "node:assert/strict";
import test from "node:test";
import "./helpers/first-run-dom.tsx";

const { animeSteps, filmSteps, idsOfOpenTitle, storyOf, inStoryOrder } =
  await import("../src/lib/watch-order.ts");
const { stepSeen } = await import("../src/lib/watch-order-seen.ts");
const { setManualWatchedMany } = await import("../src/lib/manual-watched.ts");
const { setMovieWatchedLocal } = await import("../src/lib/movie-watched.ts");

const entry = (id: number, startDate: string | undefined, more: object = {}, meta: object = {}) =>
  ({
    meta: { id: `kitsu:${id}`, type: "series", name: `Part ${id}`, ...meta },
    year: startDate ? Number(startDate.slice(0, 4)) : 0,
    startDate,
    episodeCount: 12,
    subtype: "TV",
    isCurrent: false,
    isUpcoming: false,
    ...more,
  }) as never;
const ids = (steps: { meta: { id: string } }[]) => steps.map((s) => s.meta.id);

test("by release: what is out first, then what is announced, what has no day at the end", () => {
  const steps = animeSteps(
    [
      entry(5, undefined, { isUpcoming: true }),
      entry(3, "2021-10-01"),
      entry(4, "2031-01-01", { isUpcoming: true }),
      entry(1, "2019-04-01"),
      entry(6, undefined, { year: 0 }),
      entry(2, "2020-12-25", { subtype: "movie" }, { type: "movie" }),
    ],
    "kitsu:3",
    true,
  );
  assert.deepEqual(ids(steps), ["kitsu:1", "kitsu:2", "kitsu:3", "kitsu:6", "kitsu:4", "kitsu:5"]);
  assert.deepEqual(
    steps.map((s) => s.here),
    [false, false, true, false, false, false],
  );
  assert.equal(steps[1].kind, "film");
});

test("a year without a day comes before the days of that year, and one title is one step", () => {
  const steps = animeSteps(
    [entry(1, "2020-05-01"), entry(2, undefined, { year: 2020 }), entry(1, "2020-05-01")],
    "kitsu:1",
    true,
  );
  assert.deepEqual(ids(steps), ["kitsu:2", "kitsu:1"]);
});

test("18+ parts stay out while they are hidden, except the page that is open", () => {
  const list = [
    entry(1, "2019-01-01"),
    entry(2, "2020-01-01", {}, { adult: true }),
    entry(3, "2021-01-01", {}, { adult: true }),
  ];
  assert.deepEqual(ids(animeSteps(list, "kitsu:3", true)), ["kitsu:1", "kitsu:3"]);
  assert.equal(animeSteps(list, "kitsu:1", false).length, 3);
});

test("one title alone is no order", () => {
  assert.deepEqual(animeSteps([entry(1, "2019-01-01")], "kitsu:1", true), []);
  assert.deepEqual(filmSteps([], ["tmdb:movie:1"], true), []);
});

test("films of a collection, with the open one found by either of its ids", () => {
  const film = (id: number, releaseDate?: string, adult = false) =>
    ({ id: `tmdb:movie:${id}`, type: "movie", name: `Film ${id}`, releaseDate, adult }) as never;
  const steps = filmSteps(
    [
      film(3, "2999-01-01"),
      film(1, "2001-01-01"),
      film(4),
      film(2, "2003-01-01"),
      film(9, "2002-01-01", true),
    ],
    ["tt0000002", "tmdb:movie:2"],
    true,
  );
  assert.deepEqual(ids(steps), ["tmdb:movie:1", "tmdb:movie:2", "tmdb:movie:3", "tmdb:movie:4"]);
  assert.equal(steps[1].here, true);
  assert.deepEqual(
    steps.map((s) => s.upcoming),
    [false, false, true, true],
  );
});

const day = (year: number, month?: number) => ({ year, month: month ?? null, day: null });
const story = (links: [number, number][], days: Record<number, ReturnType<typeof day>>) =>
  storyOf(links, new Map(Object.entries(days).map(([id, d]) => [Number(id), d])));

test("story order: a film from before the first season goes first", () => {
  assert.deepEqual(
    story(
      [
        [9, 1],
        [1, 2],
      ],
      { 1: day(2020), 9: day(2021), 2: day(2023) },
    ),
    [9, 1, 2],
  );
});

test("no story order where it is the release order, or where the data leaves it open", () => {
  assert.equal(
    story(
      [
        [1, 2],
        [2, 3],
      ],
      { 1: day(2019), 2: day(2020), 3: day(2021) },
    ),
    null,
    "the same",
  );
  assert.equal(
    story(
      [
        [2, 1],
        [3, 1],
      ],
      { 1: day(2019), 2: day(2020), 3: day(2021) },
    ),
    null,
    "two could be first",
  );
  assert.equal(
    story(
      [
        [2, 1],
        [1, 2],
      ],
      { 1: day(2019), 2: day(2020) },
    ),
    null,
    "a circle",
  );
  assert.equal(story([], {}), null, "nothing known");
  assert.equal(
    story(
      [
        [2, 1],
        [4, 3],
      ],
      { 1: day(2019), 2: day(2020), 3: day(2018), 4: day(2021) },
    ),
    null,
    "two stories",
  );
});

test("the same year without months is no proof that one came later", () => {
  assert.equal(story([[2, 1]], { 1: day(2020), 2: day(2020, 6) }), null);
  assert.deepEqual(story([[2, 1]], { 1: day(2020, 1), 2: day(2020, 6) }), [2, 1]);
});

test("what has no place in the story is said so and not guessed", () => {
  const steps = animeSteps(
    [
      entry(1, "2020-01-01"),
      entry(9, "2021-01-01"),
      entry(7, "2022-01-01"),
      entry(2, "2023-01-01"),
    ],
    "kitsu:1",
    true,
  );
  const { story: inOrder, apart } = inStoryOrder(steps, [
    "kitsu:9",
    "kitsu:1",
    "kitsu:404",
    "kitsu:2",
  ]);
  assert.deepEqual(ids(inOrder), ["kitsu:9", "kitsu:1", "kitsu:2"]);
  assert.deepEqual(ids(apart), ["kitsu:7"]);
});

test("a season has its tick once every episode was seen, whatever season number they were kept under", () => {
  const [step] = animeSteps(
    [entry(71, "2020-01-01", { episodeCount: 3 }), entry(72, "2021-01-01")],
    "kitsu:72",
    true,
  );
  assert.deepEqual(stepSeen(step), { seen: 0, all: false });
  setManualWatchedMany(
    "kitsu:71",
    [
      { season: 1, episode: 1 },
      { season: 2, episode: 2 },
    ],
    true,
  );
  assert.deepEqual(stepSeen(step), { seen: 2, all: false });
  setManualWatchedMany(
    "kitsu:71",
    [
      { season: 1, episode: 3 },
      { season: 1, episode: 2 },
    ],
    true,
  );
  assert.deepEqual(stepSeen(step), { seen: 3, all: true });
  assert.deepEqual(
    stepSeen({ ...step, episodes: undefined }),
    { seen: 3, all: false },
    "how many there are isn't known",
  );
});

test("a film has its tick when it was seen, under any id it has", () => {
  const steps = filmSteps(
    [1, 2].map((n) => ({
      id: `tmdb:movie:88${n}`,
      type: "movie",
      name: "x",
      releaseDate: "2001-01-01",
    })) as never,
    ["tmdb:movie:881"],
    true,
  );
  setMovieWatchedLocal("tt0088100", true);
  assert.equal(stepSeen(steps[0]).all, false);
  assert.equal(stepSeen(steps[0], ["tt0088100"]).all, true);
  setMovieWatchedLocal("tmdb:movie:882", true);
  assert.equal(stepSeen(steps[1]).all, true);
});

test("the second number a mark is kept under doesn't count as another episode", () => {
  // Thirteen episodes that IMDb counts on from the twelve before them.
  const later = {
    ...animeSteps(
      [
        {
          meta: { id: "kitsu:501", type: "series", name: "A" },
          year: 2001,
          startDate: "2001-01-01",
          episodeCount: 12,
          subtype: "TV",
          isCurrent: false,
          isUpcoming: false,
        },
        {
          meta: { id: "kitsu:502", type: "series", name: "B" },
          year: 2002,
          startDate: "2002-01-01",
          episodeCount: 13,
          subtype: "TV",
          isCurrent: true,
          isUpcoming: false,
        },
      ],
      "kitsu:502",
      true,
    )[1],
  };
  const both = (n: number) => [
    { season: 1, episode: n },
    { season: 1, episode: n + 12 },
  ];
  setManualWatchedMany("kitsu:502", both(1), true);
  assert.deepEqual(stepSeen(later), { seen: 1, all: false });
  for (let n = 2; n <= 12; n++) setManualWatchedMany("kitsu:502", both(n), true);
  assert.deepEqual(stepSeen(later), { seen: 12, all: false });
  setManualWatchedMany("kitsu:502", both(13), true);
  assert.deepEqual(stepSeen(later), { seen: 13, all: true });
  // Kept under one number only, all thirteen are thirteen.
  const plain = { ...later, meta: { ...later.meta, id: "kitsu:503" } };
  setManualWatchedMany(
    "kitsu:503",
    Array.from({ length: 13 }, (_, i) => ({ season: 1, episode: i + 1 })),
    true,
  );
  assert.deepEqual(stepSeen(plain), { seen: 13, all: true });
});

test("an anime film is not ticked because of an unrelated film with its number", () => {
  const film = { meta: { id: "kitsu:4711", type: "movie", name: "Ours" }, kind: "film" } as never;
  setMovieWatchedLocal("tmdb:movie:4711", true);
  const anime = idsOfOpenTitle("kitsu:4711", { id: 4711, imdbId: "tt0004711" }, true);
  assert.deepEqual(anime, ["kitsu:4711", "tt0004711"]);
  assert.equal(stepSeen(film, anime).all, false);
  const other = idsOfOpenTitle("tt0004712", { id: 4711 }, false);
  assert.equal(stepSeen({ ...(film as object) } as never, other).all, true);
});
