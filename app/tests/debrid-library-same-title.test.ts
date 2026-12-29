import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fetchLibraryStreams } from "../src/lib/streams/library.ts";

// A name that was merely part of another was enough, so the debrid library offered "His Dark
// Materials" for "Dark", and Instant play could start it. What is surely the title may start by
// itself; what only may be it is listed behind the others and waits for a person.
type Query = { type: "movie" | "series"; title: string; [key: string]: unknown };
type Verdict = "sure" | "listed" | "out";

async function rowsFor(query: Query, ...entries: Array<string | [string, string[]]>) {
  const data = entries.map((entry, i) => {
    const [name, files] = typeof entry === "string" ? [entry, []] : entry;
    const hash = String(i).repeat(40);
    return { slug: "rd", id: String(i), hash, name, files: files.map((file) => ({ name: file })) };
  });
  const store = { slug: "rd", listLibrary: async () => ({ ok: true, data }) };
  return fetchLibraryStreams(
    [store as any],
    { imdbId: "tt0000001", ...query } as any,
    new AbortController().signal,
  );
}
async function verdict(query: Query, entry: string | [string, string[]]): Promise<Verdict> {
  const [row] = await rowsFor(query, entry);
  return !row ? "out" : row.unsure ? "listed" : "sure";
}
const show = (title: string, year?: number, otherTitles?: string[]): Query => ({
  ...{ type: "series", title, year, season: 1, episode: 4, otherTitles },
});
const film = (title: string, year: number, otherTitles?: string[]): Query => ({
  ...{ type: "movie", title, year, otherTitles },
});

const TABLE: Array<[Query, Array<[string | [string, string[]], Verdict]>]> = [
  [
    film("The Quiet Harbour", 2024),
    [
      ["The.Quiet.Harbour.2024.1080p.WEB-DL.DDP5.1.H.264-TIDE.mkv", "sure"],
      ["The Quiet Harbour (2024).mkv", "sure"],
      ["the_quiet_harbour_2024_720p.mkv", "sure"],
      ["Quiet.Harbour.2024.1080p.mkv", "sure"],
      ["The.Quiet.Harbour.EXTENDED.2024.1080p.mkv", "sure"],
      ["The.Quiet.Harbour.GERMAN.DL.2024.1080p.mkv", "sure"],
      ["[Tide] The Quiet Harbour (2024) [1080p HEVC].mkv", "sure"],
      ["www.tide.invalid - The Quiet Harbour 2024 1080p.mkv", "sure"],
      ["[ www.tide.invalid ] - The.Quiet.Harbour.2024.mkv", "sure"],
      ["01 - The Quiet Harbour (2024).mkv", "sure"],
      [["The Quiet Harbour (2024)", ["movie.mkv"]], "sure"],
      [["The Quiet Harbour (2024)", ["The.Quiet.Harbour.mkv"]], "sure"],
      ["Film {imdb-tt0000001}.mkv", "sure"],
      ["The.Quiet.Harbour.2024.tt0000002.mkv", "out"],
      ["The Quiet Harbour 1080p.mkv", "listed"],
      ["[Tide] The Quiet Harbour [1080p HEVC]", "listed"],
      ["The.Quiet.Harbour.2023.1080p.mkv", "listed"],
      ["The.Quiet.Harbour.The.Long.Night.2024.mkv", "listed"],
      ["The.Quiet.Harbour.2019.1080p.mkv", "out"],
      ["The.Quiet.Harbour.S01E04.1080p.mkv", "out"],
      ["The.Quiet.Harbour.2.1080p.mkv", "out"],
      ["The.Loud.Mountain.2024.1080p.mkv", "out"],
      ["The.Quiet.Harbour.2024.Trailer.mkv", "listed"],
    ],
  ],
  [
    film("It", 2017),
    [
      ["It.2017.mkv", "sure"],
      ["Split.2017.mkv", "out"],
    ],
  ],
  [
    film("Ma", 2019),
    [
      ["Ma.2019.mkv", "sure"],
      ["Captain.Marvel.2019.mkv", "out"],
    ],
  ],
  [
    film("Rocky", 1976),
    [
      ["Rocky.1976.mkv", "sure"],
      ["Rocky.II.1979.mkv", "out"],
    ],
  ],
  [
    film("Rocky II", 1979),
    [
      ["Rocky.2.1979.mkv", "sure"],
      ["Rocky.1976.mkv", "out"],
    ],
  ],
  [
    film("1917", 2019),
    [
      ["1917.2019.1080p.mkv", "sure"],
      ["1917.1080p.mkv", "listed"],
    ],
  ],
  [film("Blade Runner 2049", 2017), [["Blade.Runner.2049.2017.1080p.mkv", "sure"]]],
  [
    film("Dune", 2021),
    [
      ["Dune.Part.One.2021.mkv", "sure"],
      ["Dune.1984.mkv", "out"],
    ],
  ],
  [
    film("Dune: Part Two", 2024),
    [
      ["Dune.Part.2.2024.mkv", "sure"],
      ["Dune.2024.mkv", "listed"],
    ],
  ],
  [film("Star Wars", 1977), [["Star.Wars.Episode.IV.A.New.Hope.1977.mkv", "listed"]]],
  [film("Borat: Cultural Learnings", 2006), [["Borat.2006.mkv", "listed"]]],
  [
    film("Heat", 1995),
    [
      ["The.Heat.mkv", "listed"],
      ["The.Heat.2013.mkv", "out"],
    ],
  ],
  [film("Amélie", 2001), [["Amelie.2001.mkv", "sure"]]],
  [film("Spider-Man: No Way Home", 2021), [["Spiderman.No.Way.Home.2021.mkv", "sure"]]],
  [film("Parasite", 2019, ["Gisaengchung"]), [["Parasite.Gisaengchung.2019.mkv", "sure"]]],
  [film("千と千尋の神隠し", 2001), [["千と千尋の神隠し.2001.mkv", "sure"]]],
  [film("Брат", 1997, ["Brother"]), [["Брат.1997.1080p.mkv", "sure"]]],
  [
    film("[REC]", 2007),
    [
      ["[REC].2007.mkv", "sure"],
      ["[Tide] [REC] 2007.mkv", "sure"],
    ],
  ],
  [film("[REC]²", 2009), [["[REC] 2 (2009).mkv", "sure"]]],
  [film("2", 2009), [["[REC] 2 (2009).mkv", "out"]]],
  [film("(500) Days of Summer", 2009), [["(500) Days of Summer 2009.mkv", "sure"]]],
  [
    show("The Quiet Show", 2020),
    [
      ["The.Quiet.Show.S01E04.1080p.mkv", "sure"],
      ["The Quiet Show - 1x04 - The Tide.mkv", "sure"],
      ["www.tide.invalid - The Quiet Show S01E04 720p.mkv", "sure"],
      ["[Tide] The Quiet Show - 04 [1080p].mkv", "sure"],
      ["[Tide] The Quiet Show S1 - 04 (1080p) [ABCD1234].mkv", "sure"],
      ["[Tide][The Quiet Show][04][1080p].mkv", "sure"],
      ["【Tide】The Quiet Show 04.mkv", "sure"],
      ["The.Quiet.Show.S01.1080p", "sure"],
      [["The Quiet Show S01", ["S01E03.mkv", "S01E04.mkv"]], "sure"],
      [["The Quiet Show", ["Season 1/The.Quiet.Show.S01E04.mkv"]], "sure"],
      [["The Quiet Show S01", ["03.mkv", "04.mkv", "05.mkv"]], "sure"],
      ["The.Quiet.Show.US.S01E04.mkv", "listed"],
      ["The.Quiet.Show.2023.S01E04.mkv", "listed"],
      ["The.Quiet.Show.The.Return.S01E04.mkv", "listed"],
      ["The.Quiet.Show.1978.S01E04.mkv", "out"],
      ["The.Quiet.Show.S02E04.mkv", "out"],
      ["The.Quiet.Show.S01E05.mkv", "out"],
      ["[Tide] The Quiet Show - 05 [1080p].mkv", "out"],
      ["[Tide] The Quiet Show S2 - 04 [1080p].mkv", "out"],
      [["The Quiet Show S01", ["S01E03.mkv", "S01E05.mkv"]], "out"],
    ],
  ],
  [
    show("Dark", 2017),
    [
      ["Dark.S01E04.mkv", "sure"],
      ["His.Dark.Materials.S01E04.mkv", "out"],
    ],
  ],
  [show("From", 2022), [["Tales.from.the.Loop.S01E04.mkv", "out"]]],
  [
    show("You", 2018),
    [
      ["You.S01E04.mkv", "sure"],
      ["Young.Sheldon.S01E04.mkv", "out"],
    ],
  ],
  [show("Lost", 2004), [["Lost.in.Space.S01E04.mkv", "listed"]]],
  [show("CSI: Crime Scene Investigation", 2000), [["CSI.S01E04.mkv", "listed"]]],
  [show("Andor", 2022), [["Star.Wars.Andor.S01E04.mkv", "listed"]]],
  [show("Star Trek", 1966), [["Star.Trek.Discovery.S01E04.mkv", "listed"]]],
  [show("Law & Order", 1990), [["Law.and.Order.S01E04.mkv", "sure"]]],
  [show("Marvel's Agents of S.H.I.E.L.D.", 2013), [["Agents.of.SHIELD.S01E04.mkv", "sure"]]],
  [
    show("Reply 1988", 2015),
    [
      ["Reply.1988.S01E04.mkv", "sure"],
      ["Reply.1997.S01E04.mkv", "out"],
    ],
  ],
  [
    show("Attack on Titan", 2013, ["Shingeki no Kyojin"]),
    [["[Tide] Shingeki no Kyojin - 04.mkv", "sure"]],
  ],
  [
    { ...show("Attack on Titan 2nd Season", 2017), season: undefined },
    [
      ["Attack.on.Titan.S02E04.mkv", "sure"],
      ["Attack.on.Titan.S01E04.mkv", "out"],
      ["[Tide] Attack on Titan - 04.mkv", "listed"],
    ],
  ],
];

for (const [query, names] of TABLE)
  test(`the library's files for ${query.title} (${query.year})`, async () => {
    for (const [entry, expected] of names)
      assert.equal(await verdict(query, entry), expected, JSON.stringify(entry));
  });

test("one of a title's two years leaves a file without a year in doubt", async () => {
  const query = show("The Quiet Show", 2020);
  const own = "The.Quiet.Show.S01E04.mkv";
  assert.deepEqual(
    (await rowsFor(query, own, "The.Quiet.Show.1978.S01E04.mkv")).map((row) => row.unsure),
    [true],
  );
  assert.deepEqual(
    (await rowsFor(query, own, "The.Quiet.Show.2020.S01E05.mkv")).map((row) => row.unsure),
    [undefined],
  );
});

test("a folder's surely right file goes before one that may be right", async () => {
  const names = ["The.Quiet.Harbour.The.Long.Night.2024.mkv", "The.Quiet.Harbour.2024.mkv"];
  const [row] = await rowsFor(film("The Quiet Harbour", 2024), ["Films", names]);
  assert.deepEqual([row.name, row.fileIdx, row.unsure], [names[1], 1, undefined]);
});

test("a source is named after its real file, or its folder when the folder was meant", async () => {
  const [row] = await rowsFor(film("The Quiet Harbour", 2024), [
    "The Quiet Harbour (2024)",
    ["sample.mkv", "movie.mkv"],
  ]);
  assert.equal(row.name, "The Quiet Harbour (2024)");
});

test("the library is asked with the title's other names", () => {
  const pipeline = readFileSync(new URL("../src/lib/streams/pipeline.ts", import.meta.url), "utf8");
  assert.match(pipeline, /otherTitles: input\.trust\?\.expectedTitles/);
});

for (const shape of [
  "[Tide] The Quiet Show S01E0# [1080p].mkv",
  "[Tide] The Quiet Show - 0# [1080p].mkv",
  "[Tide] The Quiet Show - 0# (1080p) [ABCD1234].mkv",
  "[Tide][The Quiet Show][0#][1080p].mkv",
  "【Tide】The Quiet Show 0#.mkv",
])
  test(`episodes named by their group are found in a folder: ${shape}`, async () => {
    const files = [1, 2, 3, 4, 5].map((n) => shape.replace("#", String(n)));
    for (const folder of ["Downloads", "[Tide] The Quiet Show (BD 1080p)"]) {
      const [row] = await rowsFor(show("The Quiet Show"), [folder, files]);
      assert.deepEqual([row.name, row.unsure], [files[3], undefined], folder);
      assert.deepEqual(await rowsFor(show("Tide"), [folder, files]), [], "nor the group");
    }
  });
