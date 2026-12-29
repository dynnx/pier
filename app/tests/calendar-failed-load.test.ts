import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
import * as calendarPartial from "../src/lib/calendar-partial.ts";
import * as calendarTime from "../src/lib/calendar-time.ts";
import * as dates from "../src/lib/dates.ts";

type Item = { id: string; releaseDate: string };

const real: Record<string, unknown> = {
  "calendar-partial": calendarPartial,
  "calendar-time": calendarTime,
  dates,
};

function load(path: string, mocks: Record<string, unknown>): any {
  const code = ts.transpileModule(
    readFileSync(new URL(`../src/lib/${path}`, import.meta.url), "utf8"),
    { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } },
  ).outputText;
  const module = { exports: {} };
  new Function("require", "module", "exports", code)(
    (id: string) => mocks[id] ?? real[id.replace(/^\.+\//, "")] ?? {},
    module,
    module.exports,
  );
  return module.exports;
}

const offline = () => Promise.reject(new Error("offline"));

/** The real Simkl list and calendar modules over one fake connection. */
function simkl() {
  const net = { down: false, status: 200, asked: 0 };
  let session: { accessToken: string } | null = { accessToken: "one" };
  const listeners: (() => void)[] = [];
  const watchlist = load("simkl/watchlist.ts", {
    "./activities/gate": { currentActivitiesAll: async () => "marker" },
    "./session": { subscribeSession: (fn: () => void) => void listeners.push(fn) },
    "./client": {
      simklRequest: async () => {
        net.asked += 1;
        if (net.down) return offline();
        return { movies: [{ movie: { title: session!.accessToken, ids: { imdb: "tt1234567" } } }] };
      },
    },
  });
  const cdn = load("simkl/calendar.ts", {
    "@/lib/safe-fetch": {
      safeFetch: async () => {
        if (net.down) return offline();
        return { ok: net.status === 200, status: net.status, json: async () => ({}) };
      },
    },
    "./config": {},
    "./calendar-data": {
      parseSimklCalendar: () => [{ title: "Tideline", date: "2026-12-05", ids: { imdb: "tt2" } }],
    },
  });
  const sources = load("calendar-sources.ts", {
    "./calendar-time": calendarTime,
    "./simkl/session": { isAuthenticated: () => !!session, getSession: () => session },
    "./simkl/watchlist": watchlist,
    "./simkl/calendar": cdn,
    "./calendar-library": {
      resolveSavedCalendar: async (rows: { id: string; name: string }[]) =>
        rows.map((row) => ({ id: row.name, releaseDate: "2026-12-05" })),
    },
  });
  return {
    net,
    sources,
    watchlist,
    signIn: (accessToken: string) => {
      session = { accessToken };
      listeners.forEach((fn) => fn());
    },
  };
}

test("a dropped connection is an error, not half an hour of an empty Simkl calendar", async () => {
  const { net, sources } = simkl();
  const month = () => sources.fetchSimklCalendar(2026, 11, { tmdbKey: "" }) as Promise<Item[]>;
  net.down = true;
  await assert.rejects(month(), /offline/);
  net.down = false;
  assert.equal((await month()).length, 1, "the next look loads it");
});

test("the Simkl calendar of one profile is not shown to the next", async () => {
  const app = simkl();
  const month = () => app.sources.fetchSimklCalendar(2026, 11, { tmdbKey: "" }) as Promise<Item[]>;
  assert.equal((await month())[0].id, "one");
  app.signIn("two");
  assert.equal((await month())[0].id, "two");
});

test("Simkl premieres are asked for again after a failure, and a missing month is empty", async () => {
  const { net, sources } = simkl();
  const month = (at: number) => sources.fetchSimklPremieresCalendar(2026, at) as Promise<Item[]>;
  net.down = true;
  await assert.rejects(month(11));
  net.down = false;
  net.status = 503;
  await assert.rejects(month(11));
  net.status = 200;
  assert.ok((await month(11)).length > 0);
  net.status = 404;
  assert.deepEqual(await month(10), []);
});

test("a failed dub schedule neither empties the calendar nor hides dub badges for good", async () => {
  let down = true;
  const dub = load("providers/anime-dub-sub.ts", {
    "@/lib/safe-fetch": {
      safeFetch: async () => (down ? offline() : { ok: true, json: async () => [] }),
    },
  });
  const sources = load("calendar-sources.ts", {
    "./calendar-time": calendarTime,
    "./providers/anime-dub-sub": dub,
  });
  await assert.rejects(sources.fetchAnimeDubCalendar(2026, 11), /offline/);
  down = false;
  assert.deepEqual(await sources.fetchAnimeDubCalendar(2026, 11), []);
});

function tmdb(answer: (path: string) => { status: number; results?: unknown[] }) {
  return load("calendar.ts", {
    "@/lib/safe-fetch": {
      safeFetch: async (address: string) => {
        const { status, results = [] } = answer(new URL(address).pathname);
        return { ok: status === 200, status, json: async () => ({ results }) };
      },
    },
  });
}
const range = ["key", "2026-12-01", "2026-12-31", "US"] as const;
const film = { id: 7, title: "Tideline", release_date: "2026-12-05" };

test("TMDB refusing everything is an error, one list down is not", async () => {
  await assert.rejects(tmdb(() => ({ status: 401 })).fetchCalendarRange(...range), /401/);
  const some = tmdb((path) =>
    path.endsWith("/movie") ? { status: 200, results: [film] } : { status: 500 },
  );
  const rows = await some.fetchCalendarRange(...range);
  assert.deepEqual(
    rows.map((row: Item) => row.id),
    ["tmdb:movie:7"],
  );
  assert.deepEqual(await tmdb(() => ({ status: 200 })).fetchCalendarRange(...range), []);
});

test("the custom calendar says so too when TMDB is down", async () => {
  const custom = {
    apiKey: "key",
    region: "US",
    start: range[1],
    end: range[2],
    filters: {
      trackedPeople: [],
      genres: [{ id: 18, name: "Drama", mediaType: "movie" }],
      watchProviders: [],
      originCountries: [],
      mediaTypes: { movie: true, tv: true, anime: true },
    },
  };
  await assert.rejects(tmdb(() => ({ status: 503 })).fetchCustomCalendar(custom), /503/);
});

test("the Trakt calendar covers the whole month and says when Trakt is down", async () => {
  const asked: string[] = [];
  let down = false;
  const trakt = load("trakt/calendar.ts", {
    "./client": {
      traktRequest: async (path: string) => {
        asked.push(path);
        if (down) return offline();
        if (!path.includes("/my/shows/")) return [];
        return [
          {
            // Shown on the evening of the second of the month in the US.
            first_aired: "2026-02-03T02:00:00.000Z",
            episode: { season: 1, number: 2, ids: {} },
            show: { title: "Tideline", year: 2026, ids: { tmdb: 9 } },
          },
        ];
      },
    },
  });
  const sources = load("calendar-sources.ts", {
    "./calendar-time": calendarTime,
    "./trakt/calendar": trakt,
  });
  const rows = (await sources.fetchTraktCalendar(2026, 1)) as Item[];
  assert.equal(rows.length, 1);
  assert.deepEqual(asked.sort(), [
    "/calendars/my/movies/2026-01-31/33",
    "/calendars/my/shows/2026-01-31/33",
  ]);
  down = true;
  await assert.rejects(sources.fetchTraktCalendar(2026, 1), /offline/);
  await assert.rejects(sources.fetchAnticipatedCalendar(2026, 1), /offline/);
});

/** Trakt with these shows and films. A part of the address that is down answers with an error. */
function trakt(shows: unknown[], movies: unknown[] = [], down = "nothing") {
  const client = {
    traktRequest: async (path: string) => {
      if (path.includes(down)) throw new Error("503");
      return path.includes("/movies/") ? movies : shows;
    },
  };
  return load("calendar-sources.ts", {
    "./cinemeta": { meta: async () => null },
    "./trakt/calendar": load("trakt/calendar.ts", { "./client": client }),
  });
}
const airing = (first_aired: string, number = 1, ids: object = { tmdb: 9 }) => ({
  first_aired,
  episode: { season: 1, number, ids: {} },
  show: { title: "Tideline", year: 2026, ids, first_aired },
});

test("Trakt still shows the series when only the list of films is down, and the other way round", async () => {
  const shows = [airing("2026-12-05T15:00:00.000Z")];
  const movies = [
    { released: "2026-12-06", movie: { title: "Low Water", ids: {}, released: "2026-12-06" } },
  ];
  for (const down of ["/movies/", "/shows/"]) {
    const sources = trakt(shows, movies, down);
    assert.equal((await sources.fetchTraktCalendar(2026, 11)).length, 1, down);
    assert.equal((await sources.fetchAnticipatedCalendar(2026, 11)).length, 1, down);
  }
});

test("Simkl shows what came, and asks again for the part that did not", async () => {
  let down = true;
  const list = (id: string) => [{ type: "show", title: id, ids: { imdb: id } }];
  const sources = load("calendar-sources.ts", {
    "./simkl/session": { getSession: () => ({ accessToken: "a" }) },
    "./simkl/watchlist": {
      fetchWatchlist: async () => (down ? offline() : list("tt1")),
      fetchWatchingItems: async () => list("tt2"),
    },
    "./calendar-library": {
      resolveSavedCalendar: async (rows: { id: string }[]) =>
        rows.map(({ id }) => ({ id, releaseDate: "2026-12-05" })),
    },
  });
  const month = async () =>
    ((await sources.fetchSimklCalendar(2026, 11, { tmdbKey: "" })) as Item[]).map((row) => row.id);
  assert.deepEqual(await month(), ["tt2"]);
  down = false;
  assert.deepEqual(await month(), ["tt1", "tt2"]);
});

test("Simkl premieres still come when only the file of films is down", async () => {
  let down = true;
  const cdn = load("simkl/calendar.ts", {
    "@/lib/safe-fetch": {
      safeFetch: async (address: string) =>
        down && address.includes("movie_release")
          ? { ok: false, status: 503 }
          : { ok: true, status: 200, json: async () => ({}) },
    },
    "./config": {},
    "./calendar-data": {
      parseSimklCalendar: () => [{ title: "Tideline", date: "2026-12-05", ids: { imdb: "tt2" } }],
    },
  });
  const sources = load("calendar-sources.ts", { "./simkl/calendar": cdn });
  assert.equal((await sources.fetchSimklPremieresCalendar(2026, 11)).length, 2);
  down = false;
  assert.equal((await sources.fetchSimklPremieresCalendar(2026, 11)).length, 3);
});

async function inZone(zone: string, run: () => Promise<void>): Promise<void> {
  const home = process.env.TZ;
  process.env.TZ = zone;
  try {
    await run();
  } finally {
    if (home === undefined) delete process.env.TZ;
    else process.env.TZ = home;
  }
}
const daysOf = (rows: Item[]) => rows.map((row) => row.releaseDate);

test("Trakt days follow the clock here, with and without an IMDb number", () =>
  inZone("America/Chicago", async () => {
    for (const ids of [{ imdb: "tt5" }, { tmdb: 9 }]) {
      const shows = [
        airing("2026-07-14T00:00:00.000Z", 1, ids),
        airing("2026-07-21T01:00:00.000Z", 2, ids),
      ];
      const rows = await trakt(shows).fetchTraktCalendar(2026, 6);
      assert.deepEqual(daysOf(rows), ["2026-07-13", "2026-07-20"]);
    }
    const premiere = trakt([airing("2026-08-01T01:00:00.000Z")]);
    assert.deepEqual(daysOf(await premiere.fetchAnticipatedCalendar(2026, 6)), ["2026-07-31"]);
    assert.deepEqual(await premiere.fetchAnticipatedCalendar(2026, 7), []);
  }));

test("Simkl premieres follow the clock here, also over the end of a month", async () => {
  const files: Record<string, string[]> = {
    "2026/11": ["2026-11-30T20:00:00Z"],
    "2026/12": ["2026-12-01T02:00:00Z", "2026-12-05", "2026-12-31T20:00:00Z"],
    "2027/1": ["2027-01-01T02:00:00Z"],
  };
  const premieres = () => {
    const cdn = load("simkl/calendar.ts", {
      "@/lib/safe-fetch": {
        safeFetch: async (address: string) => {
          const month = Object.keys(files).find((key) => address.includes(`v2/${key}/tv.json`));
          return { ok: true, status: 200, json: async () => files[month ?? ""] ?? [] };
        },
      },
      "./config": {},
      "./calendar-data": {
        parseSimklCalendar: (days: string[]) =>
          days.map((date) => ({ title: date, date, ids: { imdb: date } })),
      },
    });
    return cdn.fetchSimklCdnCalendar(2026, 11) as Promise<Item[]>;
  };
  await inZone("America/Chicago", async () =>
    assert.deepEqual(daysOf(await premieres()), ["2026-12-05", "2026-12-31", "2026-12-31"]),
  );
  await inZone("Asia/Tokyo", async () =>
    assert.deepEqual(daysOf(await premieres()), ["2026-12-01", "2026-12-01", "2026-12-05"]),
  );
});

test("Simkl premieres ask again when only the neighbour month did not come (BUG 75)", async () => {
  const net = { down: "2027/1/", asked: 0 };
  const files: Record<string, string[]> = {
    "2026/12/": ["2026-12-05"],
    "2027/1/": ["2027-01-01T02:00:00Z"],
  };
  const cdn = load("simkl/calendar.ts", {
    "@/lib/safe-fetch": {
      safeFetch: async (address: string) => {
        net.asked += 1;
        if (net.down && address.includes(net.down)) return { ok: false, status: 503 };
        const month = Object.keys(files).find((key) => address.includes(`v2/${key}tv.json`));
        return { ok: true, status: 200, json: async () => files[month ?? ""] ?? [] };
      },
    },
    "./config": {},
    "./calendar-data": {
      parseSimklCalendar: (days: string[]) =>
        days.map((date) => ({ title: date, date, ids: { imdb: date } })),
    },
  });
  const sources = load("calendar-sources.ts", { "./simkl/calendar": cdn });
  const month = async () => daysOf(await sources.fetchSimklPremieresCalendar(2026, 11));
  await inZone("America/Chicago", async () => {
    assert.deepEqual(await month(), ["2026-12-05"], "this month is shown without its neighbour");
    net.down = "";
    assert.deepEqual(await month(), ["2026-12-05", "2026-12-31"]);
    const asked = net.asked;
    await month();
    assert.equal(net.asked, asked, "a whole month is kept");
  });
});
