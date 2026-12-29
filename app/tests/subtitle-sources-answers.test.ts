// What the subtitle sources answer: their release names, their limits, and the right show.
import assert from "node:assert/strict";
import test from "node:test";
import "./_localstorage-stub.ts";
import "../src/lib/subtitles/autosync/sub-sources.ts";
import { gestdownSource, pickGestdownShow } from "../src/lib/subtitles/autosync/sub-source-gestdown.ts";
import { forgetSubtitleLists, requestSubtitleList } from "../src/lib/subtitles/list-requests.ts";
import { listedFps, listedRelease } from "../src/lib/subtitles/provider-label.ts";

const answer = (status: number, body: unknown = {}, headers = {}) =>
  new Response(JSON.stringify(body), { status, headers });

test("the same list is asked for once", async () => {
  forgetSubtitleLists();
  let calls = 0;
  const doFetch = (async () => answer(200, { n: ++calls })) as typeof fetch;
  const url = "https://one.test/a.json";
  const [a, b] = await Promise.all([
    requestSubtitleList(url, { reuse: true, doFetch }),
    requestSubtitleList(url, { reuse: true, doFetch }),
  ]);
  assert.deepEqual([a, b, calls], [{ n: 1 }, { n: 1 }, 1]);
  assert.deepEqual(await requestSubtitleList(url, { doFetch }), { n: 2 }, "a pressed search");
});

test("a failed answer is not kept as 'has none'", async () => {
  forgetSubtitleLists();
  let calls = 0;
  const doFetch = (async () => (++calls === 1 ? answer(500) : answer(200, { ok: 1 }))) as typeof fetch;
  const url = "https://two.test/a.json";
  assert.equal(await requestSubtitleList(url, { reuse: true, doFetch }), null);
  assert.deepEqual(await requestSubtitleList(url, { reuse: true, doFetch }), { ok: 1 });
});

test("a source that said too many requests is left alone, the others are not", async () => {
  forgetSubtitleLists();
  const asked: string[] = [];
  const doFetch = (async (url: string) => {
    asked.push(url);
    return url.includes("full") ? answer(429, {}, { "retry-after": "120" }) : answer(200, {});
  }) as typeof fetch;
  await requestSubtitleList("https://full.test/a.json", { reuse: true, doFetch });
  await requestSubtitleList("https://full.test/b.json", { doFetch });
  await requestSubtitleList("https://free.test/a.json", { reuse: true, doFetch });
  assert.deepEqual(asked, ["https://full.test/a.json", "https://free.test/a.json"]);
});

test("the release is read from where OpenSubtitles writes it", () => {
  const release = "Film.2020.1080p.BluRay.x264-GRP";
  assert.equal(listedRelease({ m: "i", movieReleaseName: release }), release);
  assert.equal(listedRelease({ m: "i", movieReleaseName: "", subtitleFileName: "f.srt" }), "f.srt");
  assert.equal(listedRelease({ m: "i" }), undefined);
  assert.equal(listedRelease({ m: release }), release);
  assert.deepEqual([23976, 0, undefined].map(listedFps), [23.976, undefined, undefined]);
});

test("Gestdown gives the show that was meant or none", () => {
  const offices = [
    { id: "uk", name: "The Office (UK)", tmdbId: 2996 },
    { id: "us", name: "The Office (US)", tmdbId: 2316 },
  ];
  const pick = (title: string, more = {}, shows = offices) =>
    pickGestdownShow(shows, { title, type: "series", ...more } as never)?.id;
  assert.equal(pick("The Office"), undefined);
  assert.equal(pick("The Office", { candidateIds: ["tmdb:tv:2316:1:1"] }), "us");
  assert.equal(pick("The Office (US)"), "us");
  assert.equal(pick("Office Girls"), undefined);
  assert.equal(pick("The Office", { stremioId: "tmdb:2996:1:1" }, [offices[1]]), undefined);
  assert.equal(pick("Shameless", {}, [{ id: "s", name: "Shameless (US)", tmdbId: 1 }]), "s");
  assert.equal(pick("Pokémon: Go", {}, [{ id: "p", name: "Pokemon Go", tmdbId: 1 }]), "p");
});

test("Gestdown: a name that two shows have is nobody's without a number", () => {
  const both = [
    { id: "uk", name: "Shameless", tmdbId: 1906 },
    { id: "us", name: "Shameless (US)", tmdbId: 34307 },
  ];
  const pick = (title: string, more = {}) =>
    pickGestdownShow(both, { title, type: "series", ...more } as never)?.id;
  assert.equal(pick("Shameless"), undefined);
  assert.equal(pick("Shameless (US)"), "us");
  assert.equal(pick("Shameless", { candidateIds: ["tmdb:tv:1906:1:1"] }), "uk");
});

test("Gestdown: no answer is not kept as 'has none'", async (t) => {
  const query = { title: "Show", type: "series", season: 1, episode: 1, langs: ["en"] } as never;
  let subtitles: () => Response = () => answer(200);
  const page = ((globalThis as any).window ??= {});
  page.location ??= { hostname: "localhost" };
  t.mock.method(globalThis, "fetch", async (url: string) =>
    String(url).includes("/shows/") ? answer(200, { shows: [{ id: "s", name: "Show" }] }) : subtitles(),
  );
  const search = () => gestdownSource.search(query, { userAgent: "test" } as never);
  subtitles = () => answer(503);
  assert.equal(await search(), null);
  subtitles = () => {
    throw new TypeError("offline");
  };
  assert.equal(await search(), null);
  subtitles = () => new Response("<html>busy</html>");
  assert.equal(await search(), null);
  subtitles = () => answer(404);
  assert.deepEqual(await search(), []);
  subtitles = () => answer(200, { matchingSubtitles: [] });
  assert.deepEqual(await search(), []);
});
