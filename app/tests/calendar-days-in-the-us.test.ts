import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
import type { Meta } from "../src/lib/cinemeta.ts";

process.env.TZ = "America/Chicago";
const { buildDiscoverParams, EMPTY_FILTERS } =
  await import("../src/components/player/cast-modal/genre-filter-model.tsx");
const { dropUnreleased } = await import("../src/views/kids/kids-filter.ts");
const { confirmationLabel } = await import("../src/views/play-picker/picker-utils.ts");
const dates: any = await import("../src/lib/dates.ts");

const read = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");

/** Eight in the evening of the 21st in Chicago, already the 22nd in London. */
const EVENING = Date.parse("2026-12-22T02:00:00Z");

test("what comes out tomorrow is not out this evening", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: EVENING });
  const film = (releaseDate: string) => ({ id: releaseDate, releaseDate }) as unknown as Meta;
  assert.deepEqual(
    dropUnreleased([film("2026-12-21"), film("2026-12-22")]).map((m) => m.id),
    ["2026-12-21"],
  );
  const newest = buildDiscoverParams(18, "movie", { ...EMPTY_FILTERS, sort: "newest" });
  assert.equal(newest["primary_release_date.lte"], "2026-12-21");
  const season = (seasonNumber: number, airDate: string) => ({
    seasonNumber,
    airDate,
    episodeCount: 5,
  });
  t.mock.method(Math, "random", () => 0.99);
  const seasons = [season(1, "2025-01-01"), season(2, "2026-12-22")] as never;
  const path = "views/detail/random-episode-button.tsx";
  const code = run(
    path,
    "pickRandomEpisode",
    (n) => ts.isFunctionDeclaration(n) && n.name?.text === "pickRandomEpisode",
  );
  const pick = new Function("isUpcomingDate", `return ${code}`)(dates.isUpcomingDate);
  assert.equal(pick(seasons)?.season, 1);
});

/** Runs one function of a page, or the one expression in it that prints a date, as written there. */
function run(path: string, name: string, find: (node: ts.Node) => boolean) {
  const source = ts.createSourceFile(name, read(path), ts.ScriptTarget.Latest, true, 4);
  let text = "";
  const visit = (node: ts.Node) => {
    if (!text && find(node)) text = node.getText(source);
    ts.forEachChild(node, visit);
  };
  visit(source);
  assert.ok(text, `${name} in ${path}`);
  return ts.transpileModule(`(${text.replace(/^export /, "")})`, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
}
const pageFunction = (path: string, name: string) =>
  new Function(
    "localDate",
    `return ${run(path, name, (n) => ts.isFunctionDeclaration(n) && n.name?.text === name)}`,
  )(dates.localDate) as any;
const printed = (path: string, item: string, field: string) => (value: string) =>
  new Function(
    "localDate",
    item,
    `return ${run(
      path,
      field,
      (n) =>
        ts.isCallExpression(n) &&
        /\.toLocaleDateString$/.test(n.expression.getText()) &&
        n.expression.getText().includes(`${item}.${field}`),
    )}`,
  )(dates.localDate, { [field]: value }) as string;

const PRINTERS: Record<string, (value: string) => string> = {
  "Google TV": pageFunction("views/big-picture/detail/bp-detail-chrome.ts", "bpShortDate"),
  "episode page": printed("views/episode-detail.tsx", "episodeData", "airDate"),
  "episode reviews": printed("views/detail/episode-reviews-dialog.tsx", "review", "date"),
  "film reviews": printed("views/detail/letterboxd-reviews.tsx", "review", "date"),
  "episode list": pageFunction("views/detail/cinemeta-episodes.tsx", "formatAired"),
  "list in the player": pageFunction(
    "components/player/episode-panel/episode-row.tsx",
    "formatAirDate",
  ),
  "episode cards": (value) => dates.formatAirDate(value),
  "short date": (value) => dates.formatAirDateShort(value),
};

/** Runs `check` as if the computer stood in each place. */
function around(check: (zone: string, at: number) => void) {
  const home = process.env.TZ;
  try {
    ["America/Chicago", "Europe/Berlin", "Asia/Tokyo"].forEach((zone, i) => {
      process.env.TZ = zone;
      check(zone, i);
    });
  } finally {
    process.env.TZ = home;
  }
}

test("a plain day is that day everywhere, and a real air time follows the clock there", () => {
  const cases: [string, number[]][] = [
    ["2026-01-12", [12, 12, 12]],
    ["2026-01-12T00:00:00Z", [12, 12, 12]],
    ["2026-01-12T00:00:00.000Z", [12, 12, 12]],
    ["2026-01-12T02:00:00Z", [11, 12, 12]],
    ["2026-01-12T20:00:00.000Z", [12, 12, 13]],
  ];
  const wrong: string[] = [];
  around((zone, at) => {
    for (const [value, days] of cases)
      for (const [place, print] of Object.entries(PRINTERS)) {
        const day = Number(/\b1[1-3]\b/.exec(print(value))?.[0]);
        if (day !== days[at]) wrong.push(`${place}, ${zone}: ${value} shows ${print(value)}`);
      }
  });
  assert.deepEqual(wrong, []);
});

/** The day in "Jul 9, 2026" and in "7/9/2026". */
const dayOf = (text: string) =>
  Number((/^\d+\/(\d+)/.exec(text) ?? /\b(\d{1,2})\b/.exec(text))?.[1]);

/** What each kind of show says about its episodes, and the day shown in Chicago, Berlin and Tokyo. */
const SHOWS: [string, string[], number[][]][] = [
  [
    "only days",
    ["2026-07-09T00:00:00.000Z", "2026-07-16T00:00:00Z", "2026-07-23"],
    [
      [9, 9, 9],
      [16, 16, 16],
      [23, 23, 23],
    ],
  ],
  [
    // Eight in the evening in New York: midnight in London in summer, an hour later in winter.
    "an evening show",
    ["2026-10-29T00:00:00.000Z", "2026-11-05T01:00:00.000Z"],
    [
      [28, 29, 29],
      [4, 5, 5],
    ],
  ],
  [
    "one evening moved to nine",
    ["2026-07-09T00:00:00Z", "2026-07-16T01:00:00Z", "2026-07-23"],
    [
      [8, 9, 9],
      [15, 16, 16],
      [23, 23, 23],
    ],
  ],
];

test("midnight in London is an air time when the show has other air times", async (t) => {
  const { meta } = await import("../src/lib/cinemeta.ts");
  const { localDateTimeFromIso } = await import("../src/lib/calendar-time.ts");
  // The way out to the internet asks which page it is on.
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: { location: { hostname: "tauri.localhost" } },
  });
  t.after(() => Reflect.deleteProperty(globalThis, "window"));
  t.mock.method(globalThis, "fetch", async (input: string | URL | Request) => {
    const url = input instanceof Request ? input.url : String(input);
    const show = /\/meta\/series\/tt990000(\d)\.json/.exec(url);
    if (!show) return new Response("", { status: 404 });
    const released = SHOWS[Number(show[1]) - 1][1];
    const videos = released.map((value, i) => ({ season: 1, episode: i + 1, released: value }));
    return Response.json({
      meta: { id: `tt990000${show[1]}`, type: "series", name: "Show", videos },
    });
  });
  const wrong: string[] = [];
  for (const [i, [name, released, days]] of SHOWS.entries()) {
    const videos = (await meta("series", `tt990000${i + 1}`, true))?.videos ?? [];
    assert.equal(videos.length, released.length, name);
    around((zone, at) =>
      videos.forEach((video, n) => {
        const value = video.released!;
        const on = localDateTimeFromIso(value);
        const shown: Record<string, number> = { calendar: Number(on.date.slice(8)) };
        for (const [place, print] of Object.entries(PRINTERS)) shown[place] = dayOf(print(value));
        for (const [place, day] of Object.entries(shown))
          if (day !== days[n][at])
            wrong.push(`${name}, ${place}, ${zone}: ${released[n]} is shown on day ${day}`);
        // A time is only given when it is known, and then to the minute.
        assert.equal(!!on.time, days[n][0] !== days[n][2], `${name} ${zone} ${released[n]}`);
        if (on.atMs) assert.equal(Math.floor(on.atMs / 60_000) * 60_000, Date.parse(released[n]));
      }),
    );
  }
  assert.deepEqual(wrong, []);
});

test("the release days all Pier apps share", async (t) => {
  const { localDateTimeFromIso } = await import("../src/lib/calendar-time.ts");
  const file = new URL("../../tools/parity/examples/release-days.json", import.meta.url);
  const { shows } = JSON.parse(readFileSync(file, "utf8"));
  assert.ok(shows.length >= 36);
  t.mock.timers.enable({ apis: ["Date"], now: 0 });
  const home = process.env.TZ;
  const wrong: string[] = [];
  try {
    for (const { name, times, zone, days, outFrom } of shows) {
      process.env.TZ = zone;
      const episodes = times.map((released: string | null) => ({ released }));
      dates.markAirTimes(episodes);
      episodes.forEach(({ released }: { released: string | null }, i: number) => {
        const say = (what: string) => wrong.push(`${name}, ${zone}, ${times[i]}: ${what}`);
        if (!released) {
          if (dates.isUpcomingDate(released)) say("not out");
          return;
        }
        const calendar = localDateTimeFromIso(released).date;
        if (calendar !== days[i]) say(`calendar ${calendar}`);
        const at = dates.localDate(released);
        const day = [at.getFullYear(), at.getMonth() + 1, at.getDate()]
          .map((n) => String(n).padStart(2, "0"))
          .join("-");
        if (day !== days[i]) say(`day ${day}`);
        t.mock.timers.setTime(Date.parse(outFrom[i]) - 1);
        if (!dates.isUpcomingDate(released)) say("out too early");
        t.mock.timers.setTime(Date.parse(outFrom[i]));
        if (dates.isUpcomingDate(released)) say("out too late");
      });
    }
  } finally {
    process.env.TZ = home;
  }
  assert.deepEqual(wrong, []);
});

test("an air time from AniList is one at midnight in London too", async () => {
  const { applyAiringSchedule } = await import("../src/lib/anilist/next-airing.ts");
  // Nine on a Sunday morning in Tokyo.
  const episodes = [{ season: 1, episode: 1, airDate: "2026-07-12" }];
  applyAiringSchedule(episodes, { 1: Date.parse("2026-07-12T00:00:00Z") / 1000 });
  around((zone, at) =>
    assert.equal(dates.localDate(episodes[0].airDate).getDate(), [11, 12, 12][at], zone),
  );
});

test("an evening show is out at its hour, not at midnight before or after", (t) => {
  const airs = "2026-01-12T02:00:00Z";
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse(airs) - 60_000 });
  around((zone) => assert.equal(dates.isUpcomingDate(airs), true, zone));
  t.mock.timers.setTime(Date.parse(airs) + 60_000);
  around((zone) => assert.equal(dates.isUpcomingDate(airs), false, zone));
  // On the evening of the 11th in Chicago it airs today; in Berlin and Tokyo it is the 12th already.
  around((zone) => assert.equal(dates.daysFromTodayLocal(airs), 0, zone));
});

test("New Year's Day stays in its year", () => {
  around((zone) => {
    for (const releaseDate of ["2024-01-01", "2024-01-01T00:00:00Z", "2024"]) {
      const film = { type: "movie", releaseDate } as unknown as Meta;
      assert.equal(confirmationLabel(film, {} as never), "2024", `${zone} ${releaseDate}`);
    }
  });
});

test("an award given in 1995 does not say 1994", () => {
  const code = ts.transpileModule(`${read("lib/providers/wikidata.ts")}\nexport { parseRows };`, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exports: any = {};
  new Function("require", "exports", "localStorage", code)(() => dates, exports, {
    getItem: () => null,
  });
  const row = {
    awardLabel: { value: "Academy Award for Best Picture" },
    date: { value: "1995-01-01T00:00:00Z" },
  };
  around((zone) =>
    assert.equal(exports.parseRows({ results: { bindings: [row] } }, "won")[0].year, 1995, zone),
  );
});
