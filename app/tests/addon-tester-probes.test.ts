import assert from "node:assert/strict";
import test, { beforeEach } from "node:test";
import "./helpers/picker-dom.tsx";
import type { Addon } from "../src/lib/addons.ts";
import { TestFailure, type TestTarget } from "../src/lib/addons-store/tester/model.ts";
import { makeProbe, reasonFrom } from "../src/lib/addons-store/tester/probes.ts";
import { runTest } from "../src/lib/addons-store/tester/run.ts";
import { countStreams } from "../src/lib/addons-store/tester/stremio.ts";
import { coversOfManifest } from "../src/lib/addons-store/link-kind.ts";
import { installFromUrl, setAddonEnabled } from "../src/lib/addon-store.ts";
import type { Stream } from "../src/lib/streams/types.ts";

type Answer = { status?: number; json?: unknown; body?: string };
let site: (path: string, url: string) => Answer | Error = () => ({ status: 404 });
let asked: string[] = [];
globalThis.fetch = (async (input: RequestInfo | URL) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  const path = decodeURIComponent(new URL(url).pathname);
  asked.push(path);
  const answer = site(path, url);
  if (answer instanceof Error) throw answer;
  return new Response(answer.body ?? JSON.stringify(answer.json ?? {}), {
    status: answer.status ?? 200,
    headers: { "content-type": "application/json" },
  });
}) as typeof fetch;

const HOST = "https://made-up.example";
let n = 0;
const addonOf = (manifest: Partial<Addon["manifest"]>): Addon => ({
  manifest: { id: `made.up.${++n}`, name: "Made up", ...manifest },
  transportUrl: `${HOST}/a${n}/secret-key-123/manifest.json`,
});
const targetOf = (addon: Addon): TestTarget => ({
  key: `stremio|${addon.manifest.id}:${addon.transportUrl}`,
  name: addon.manifest.name,
  covers: coversOfManifest(addon.manifest),
  addon,
});
const run = async (addon: Addon) => {
  const got = await runTest(makeProbe(targetOf(addon)), {
    signal: new AbortController().signal,
    connected: async () => true,
  });
  assert.equal(got.end, "done");
  if (got.end !== "done") throw new Error("no result");
  return got.result;
};
const hash = (i: number) => String(i).padStart(40, "a");
const streams = (...names: string[]) => ({
  json: { streams: names.map((name, i) => ({ name, title: name, infoHash: hash(i) })) },
});

beforeEach(() => {
  asked = [];
  site = () => ({ status: 404 });
});

test("a mixed stream add-on is tried on anime, films and series, each by the id it knows", async () => {
  site = (path) =>
    path.includes("kitsu:12:1") ? streams() : streams("Show 1080p [Dual Audio]", "Show 720p subbed");
  const result = await run(
    addonOf({
      resources: ["stream"],
      types: ["movie", "series"],
      idPrefixes: ["tt", "kitsu"],
    }),
  );
  const kinds = (kind: string) => result.titles.filter((one) => one.kind === kind);
  assert.deepEqual(
    [kinds("anime").length, kinds("films").length, kinds("series").length],
    [10, 6, 6],
  );
  assert.equal(result.verdict, "good");
  assert.equal(result.titles[0]!.best, "1080p");
  assert.equal(result.titles[0]!.dub, true);
  assert.equal(result.titles[0]!.sub, true);
  assert.ok(asked.some((path) => path.endsWith("/stream/series/kitsu:46474:1.json")));
  assert.ok(asked.some((path) => path.endsWith("/stream/movie/kitsu:176.json")), "the film");
  assert.ok(asked.some((path) => path.endsWith("/stream/movie/tt15239678.json")));
  assert.ok(asked.some((path) => path.endsWith("/stream/series/tt4574334:1:1.json")));
  // One Piece wasn't there by its first id, so the second was tried, once.
  assert.ok(asked.some((path) => path.endsWith("/stream/series/tt0388629:1:1.json")));
  assert.equal(result.titles.find((one) => one.title === "One Piece")!.found, true);
});

test("one that takes only films is tried on films", async () => {
  site = () => streams("a 4K", "b 480p");
  const result = await run(
    addonOf({ resources: ["stream"], types: ["movie"], idPrefixes: ["tt"] }),
  );
  assert.equal(result.titles.length, 8);
  assert.ok(result.titles.every((one) => one.kind === "films" && one.best === "4K"));
});

test("a picture nobody named is not made up", () => {
  const answer = countStreams([{ name: "x", url: "https://a.example/v" } as Stream], "films");
  assert.equal(answer.count, 1);
  assert.equal(answer.best, undefined);
});

test("a row that asks for a key is not a stream", async () => {
  site = () => ({
    json: { streams: [{ name: "Oops", title: "Invalid API key", url: "https://a.example/no.mp4" }] },
  });
  const result = await run(
    addonOf({ resources: ["stream"], types: ["movie"], idPrefixes: ["tt"] }),
  );
  assert.equal(result.verdict, "key");
  assert.ok(asked.length <= 2);
});

test("a film called like a sign-in with real streams is still found", () => {
  const real = [{ name: "1080p", title: "Sign in the Sky", infoHash: hash(1) }] as Stream[];
  assert.equal(countStreams(real, "films").count, 1);
});

test("a refusal, a break and a dead server are each called by name", async () => {
  const why = async (answer: Answer | Error) => {
    asked = [];
    site = () => answer;
    const result = await run(
      addonOf({ resources: ["stream"], types: ["movie"], idPrefixes: ["tt"] }),
    );
    return [result.verdict, result.why, asked.length <= 4];
  };
  assert.deepEqual(await why({ status: 403 }), ["none", "blocked", true]);
  assert.deepEqual(await why({ status: 429 }), ["none", "busy", true]);
  assert.deepEqual(await why({ status: 503 }), ["none", "down", true]);
  assert.deepEqual(await why({ status: 401 }), ["key", "key", true]);
  assert.deepEqual(await why(new TypeError("Failed to fetch")), ["none", "down", true]);
  assert.deepEqual(await why({ body: "<html>hello</html>" }), ["none", "changed", true]);
  assert.deepEqual(await why({ json: { streams: "nope" } }), ["none", "changed", true]);
});

test("a title that isn't there is no fault", async () => {
  site = () => ({ status: 404 });
  const result = await run(
    addonOf({ resources: ["stream"], types: ["movie"], idPrefixes: ["tt"] }),
  );
  assert.deepEqual([result.verdict, result.why, result.titles.length], ["none", "empty", 8]);
});

test("hundreds of streams are counted and nothing of them is kept", async () => {
  site = () => streams(...Array.from({ length: 700 }, (_, i) => `row ${i} 1080p`));
  const addon = addonOf({ resources: ["stream"], types: ["movie"], idPrefixes: ["tt"] });
  const result = await run(addon);
  assert.equal(result.titles[0]!.count, 700);
  const text = JSON.stringify(result);
  assert.ok(text.length < 3_000);
  assert.ok(!text.includes("secret-key-123") && !text.includes("example"));
});

test("an add-on with only channels is tried on some of its own, none for adults", async () => {
  site = (path) => {
    if (path.includes("/catalog/"))
      return {
        json: {
          metas: ["News", "Porn TV", "Sport", "Kids", "Music", "Sea", "Hills"].map((name) => ({
            id: `ch:${name}`,
            type: "tv",
            name,
          })),
        },
      };
    return path.includes("Sea")
      ? { json: { streams: [] } }
      : { json: { streams: [{ name: "Live", url: "https://a.example/live.m3u8" }] } };
  };
  const result = await run(
    addonOf({
      resources: ["catalog", "stream"],
      types: ["tv"],
      idPrefixes: ["ch:"],
      catalogs: [{ type: "tv", id: "all", name: "All" }],
    }),
  );
  assert.deepEqual(
    result.titles.map((one) => one.title),
    ["News", "Sport", "Kids", "Music", "Sea"],
  );
  assert.ok(result.titles.every((one) => one.kind === "live"));
  assert.equal(result.verdict, "good");
  assert.deepEqual(result.catalog, { lists: 1, counted: 1, titles: 6 });
});

test("a catalog is searched for each title, and only a match counts", async () => {
  site = (path) => {
    const search = /search=(.*)\.json$/.exec(path)?.[1];
    if (!search)
      return { json: { metas: [1, 2, 3].map((i) => ({ id: `tt${i}`, type: "movie", name: `M${i}` })) } };
    return {
      json: {
        metas: [{ id: "tt9", type: "movie", name: search === "Casablanca" ? "Other" : search }],
      },
    };
  };
  const result = await run(
    addonOf({
      resources: ["catalog"],
      types: ["movie"],
      catalogs: [
        { type: "movie", id: "top", name: "Popular", extra: [{ name: "search" }] },
        { type: "movie", id: "new", name: "New" },
        { type: "movie", id: "only", name: "S", extra: [{ name: "search", isRequired: true }] },
      ],
    }),
  );
  assert.equal(result.titles.length, 6);
  assert.deepEqual(
    result.titles.filter((one) => !one.found).map((one) => one.title),
    ["Casablanca"],
  );
  assert.deepEqual(result.catalog, { lists: 2, counted: 2, titles: 3 });
});

test("a catalog without a search is tried list by list", async () => {
  site = (path) => ({
    json: {
      metas: path.includes("empty")
        ? []
        : [{ id: "tt1", type: "movie", name: "One" }, { id: "tt2", type: "movie", name: "Two" }],
    },
  });
  const result = await run(
    addonOf({
      resources: ["catalog"],
      types: ["movie"],
      catalogs: ["a", "b", "empty"].map((id) => ({ type: "movie", id, name: id })),
    }),
  );
  assert.deepEqual(
    result.titles.map((one) => [one.title, one.count, one.unit]),
    [
      ["a", 2, "titles"],
      ["b", 2, "titles"],
      ["empty", 0, "titles"],
    ],
  );
  assert.deepEqual(result.catalog, { lists: 3, counted: 3, titles: 2 });
});

test("subtitles are counted with their languages", async () => {
  site = () => ({
    json: { subtitles: [{ lang: "eng", url: "u1" }, { lang: "spa", url: "u2" }, { lang: "eng", url: "u3" }] },
  });
  const result = await run(
    addonOf({ resources: ["subtitles"], types: ["movie", "series"], idPrefixes: ["tt"] }),
  );
  assert.equal(result.titles.length, 10);
  assert.equal(result.titles[0]!.count, 3);
  assert.deepEqual(result.langs, ["eng", "spa"]);
  assert.equal(new Set(asked).size, asked.length);
});

test("details are asked for by the title's own id", async () => {
  site = () => ({ json: { meta: { id: "x", type: "series", name: "X" } } });
  const result = await run(
    addonOf({ resources: ["meta"], types: ["series"], idPrefixes: ["kitsu:"] }),
  );
  assert.equal(result.verdict, "good");
  assert.ok(asked.some((path) => path.endsWith("/meta/series/kitsu:1.json")), asked.join());
});

test("one that has to be set up first says so instead of failing", async () => {
  site = () => ({ json: { streams: [] } });
  const setup = { behaviorHints: { configurationRequired: true } };
  for (const manifest of [
    { resources: ["stream"], types: ["movie"], idPrefixes: ["tt"], ...setup },
    { resources: ["stream"], types: ["other"], idPrefixes: ["zz"], ...setup },
  ])
    assert.equal((await run(addonOf(manifest))).verdict, "key");
});

test("one with nothing to try is left out, without a request", async () => {
  const result = await run(addonOf({ resources: ["addon_catalog"], types: ["movie"] }));
  assert.equal(result.verdict, "unsupported");
  assert.equal(asked.length, 0);
});

test("turned off in the middle it is not asked again", async () => {
  const manifest = {
    id: "made.up.off",
    name: "Off",
    version: "1.0.0",
    resources: ["stream"],
    types: ["movie"],
    idPrefixes: ["tt"],
  };
  const url = `${HOST}/off/manifest.json`;
  site = (path) => (path.endsWith("manifest.json") ? { json: manifest } : streams("x 1080p"));
  await installFromUrl(url);
  asked = [];
  let count = 0;
  const addon = { manifest, transportUrl: url } as Addon;
  const answer = site;
  site = (path, whole) => {
    if (++count === 3) setAddonEnabled(url, false);
    return answer(path, whole);
  };
  const got = await runTest(makeProbe(targetOf(addon)), {
    signal: new AbortController().signal,
    connected: async () => true,
  });
  assert.equal(got.end, "gone");
  assert.ok(asked.length <= 4);
});

test("what other add-ons say went wrong is read from their words", () => {
  const cases: [unknown, string][] = [
    [new Error("HTTP 403"), "blocked"],
    [new Error("HTTP 429"), "busy"],
    [new Error("No connection: x"), "down"],
    [new Error("streams timed out"), "slow"],
    [new Error("Took too long to answer."), "slow"],
    [new Error("Could not be reached."), "down"],
    [new Error("undefined is not an object"), "failed"],
    [new TestFailure("key"), "key"],
  ];
  for (const [error, why] of cases) assert.equal(reasonFrom(error), why, String(error));
});

const CHANNELS = {
  resources: ["catalog", "stream"],
  types: ["tv"],
  idPrefixes: ["ch"],
  catalogs: [{ type: "tv", id: "all", name: "All" }],
};
const channels = (...metas: object[]) => {
  site = (path) =>
    path.includes("/catalog/")
      ? { json: { metas: metas.map((one, i) => ({ id: `ch:${i}`, type: "tv", ...one })) } }
      : { json: { streams: [{ url: "https://a.example/v" }] } };
};

test("an odd name of one item is no fault of the add-on", async () => {
  for (const name of [{ a: 1 }, ["x"], true]) {
    channels({ name }, { name: "Good" });
    const result = await run(addonOf(CHANNELS));
    assert.equal(result.verdict, "good", JSON.stringify(name));
    assert.deepEqual(result.titles.map((one) => one.title), ["Good"]);
  }
  channels({ name: 1917 }, { name: "Good", type: { a: 1 } });
  const numbers = await run(addonOf(CHANNELS));
  assert.deepEqual(numbers.titles.map((one) => [one.title, one.found]), [["1917", true], ["Good", true]]);
});

test("an odd name of a list or a stream is no fault of the add-on either", async () => {
  site = () => ({ json: { metas: [{ id: "a", type: "movie", name: "A" }] } });
  const lists = await run(
    addonOf({
      resources: ["catalog"],
      types: ["movie"],
      catalogs: [{ type: "movie", id: "odd", name: { a: 1 } as never }, { type: "movie", id: "b", name: "B" }],
    }),
  );
  assert.equal(lists.verdict, "good");
  assert.deepEqual(lists.titles.map((one) => one.title), ["B"]);

  site = () => ({
    json: { streams: [{ name: { a: 1 }, title: 5, url: "https://a.example/1" }, { name: "x 1080p", url: "https://a.example/2" }] },
  });
  const films = await run(addonOf({ resources: ["stream"], types: ["movie"], idPrefixes: ["tt"] }));
  assert.equal(films.verdict, "good");
  assert.equal(films.titles[0]!.best, "1080p");
});

test("a name is cut to a length that fits, and so are the languages", async () => {
  channels({ name: "N".repeat(400_000) }, { name: "Two\n  lines" }, { name: `${"x".repeat(78)}😀😀😀` });
  const result = await run(addonOf(CHANNELS));
  assert.ok(result.titles.every((one) => [...one.title].length <= 80));
  assert.equal(result.titles[1]!.title, "Two lines");
  assert.doesNotMatch(result.titles[2]!.title, /\p{Cs}/u);

  site = () => ({
    json: {
      subtitles: Array.from({ length: 3000 }, (_, i) => ({
        url: "https://a.example/s",
        lang: i ? `English - Some.Release.Name.1080p.${i} ${"y".repeat(500)}` : { a: 1 },
      })),
    },
  });
  const spoken = await run(
    addonOf({ resources: ["subtitles"], types: ["movie"], idPrefixes: ["tt"] }),
  );
  assert.equal(spoken.titles[0]!.count, 3000);
  assert.ok(JSON.stringify(spoken).length < 10_000, String(JSON.stringify(spoken).length));
});

test("no key out of the add-on's own link stands in a name", async () => {
  const config = btoa(JSON.stringify({ user: "somebody", apiKey: "Zx81hiddenZx" })).replace(/=+$/, "");
  const links: [string, string[]][] = [
    [`${HOST}/a/secret-key-123/manifest.json`, ["secret-key-123"]],
    [`${HOST}/providers=yts|realdebrid=ABCDEFGHIJ/manifest.json`, ["ABCDEFGHIJ"]],
    [`${HOST}/m/manifest.json?token=hunter&x=1`, ["hunter"]],
    [`https://me:swordfish@made-up.example/manifest.json`, ["swordfish"]],
    [`${HOST}/${config}/manifest.json`, [config, "Zx81hiddenZx"]],
    [`${HOST}/${encodeURIComponent('{"debridKey":"k9 k9/k9"}')}/manifest.json`, ["k9 k9/k9"]],
  ];
  for (const [link, keys] of links) {
    channels(
      { name: `Open ${link} now` },
      ...keys.flatMap((key) => [{ name: `News ${key}` }, { name: `${key.toUpperCase()}!` }]),
      { name: "Movies" },
    );
    const text = JSON.stringify(await run({ ...addonOf(CHANNELS), transportUrl: link })).toLowerCase();
    for (const key of keys) assert.ok(!text.includes(key.toLowerCase()), `${key} in ${text}`);
    assert.ok(text.includes("news …"), text);
  }
  // Plain words of the link are no keys.
  channels({ name: "movies in english" });
  const plain = await run({ ...addonOf(CHANNELS), transportUrl: `${HOST}/movies/english/manifest.json` });
  assert.equal(plain.titles[0]!.title, "movies in english");
});
