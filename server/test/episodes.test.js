import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { rank } from "../src/episode-rules.js";
import { connect, folder, serve, site } from "./help.js";

const RULES = "harbor.auto-download.v1";
const DAY = 86_400_000;
const VIDEO = Buffer.concat([Buffer.from([0, 0, 0, 32]), Buffer.from("ftypisom"), randomBytes(11_000_000)]);
const SHORT = VIDEO.subarray(0, 2_000_000);

/** One site that is the episode list, two add-ons and the files. */
async function world(t) {
  const log = [];
  const rules = { slow: false, streams: null, noSize: false };
  const aired = (days) => new Date(Date.now() - days * DAY).toISOString();
  const videos = [
    { id: "tt77:1:1", season: 1, episode: 1, released: aired(30), name: "Old" },
    { id: "tt77:1:2", season: 1, episode: 2, released: aired(2), name: "Two" },
    { id: "tt77:1:3", season: 1, episode: 3, released: aired(1), name: "Three" },
    { id: "tt77:1:4", season: 1, episode: 4, released: aired(-5), name: "Coming" },
  ];
  const other = await site(t, async (request, response) => {
    const url = new URL(request.url, "http://x");
    const path = decodeURIComponent(url.pathname);
    log.push(path);
    const json = (value) => response.setHeader("content-type", "application/json").end(JSON.stringify(value));
    if (path === "/meta/series/tt77.json") return json({ meta: { id: "tt77", name: "Demo Show", videos } });
    const stream = /^\/(one|two)\/stream\/series\/tt77:1:(\d)\.json$/.exec(path);
    if (stream) {
      if (rules.streams) return json({ streams: rules.streams(stream[1], stream[2]) });
      const file = (height) => ({ name: `${height}p`, url: `${other.url}/e${stream[2]}-${height}.mkv`, behaviorHints: { filename: `Demo.Show.S01E0${stream[2]}.${height}p.mkv` } });
      return json({ streams: stream[1] === "one" ? [file(720)] : [file(2160), file(1080)] });
    }
    if (!/^\/e.*\.mkv$/.test(path)) return response.writeHead(404).end();
    const match = /bytes=(\d+)-(\d*)/.exec(request.headers.range ?? "");
    const start = Number(match?.[1] ?? 0);
    const whole = path.includes("short") ? SHORT : VIDEO;
    const body = whole.subarray(start, match?.[2] ? Number(match[2]) + 1 : undefined);
    response.writeHead(206, { "content-length": body.length, "content-range": `bytes ${start}-${start + body.length - 1}/${rules.noSize ? "*" : whole.length}` });
    for (let at = 0; at < body.length && !response.destroyed; at += 500_000) {
      response.write(body.subarray(at, at + 500_000));
      if (rules.slow) await wait(60);
    }
    response.end();
  });
  const env = { HARBOR_ALLOW_HOSTS: `127.0.0.1:${other.port}`, HARBOR_TEST_CINEMETA: other.url };
  const kinds = [{ types: ["movie", "series"], prefixes: ["tt"] }];
  const way = (name) => ({ name, stream: { address: `${other.url}/${name}/stream/{type}/{id}.json?key=very-secret`, kinds } });
  return { ...other, log, rules, env, ways: [way("one"), way("two")] };
}

const rule = (more = {}) => ({ id: "tt77", title: "Demo Show", type: "series", addedAt: Date.now() - 10 * DAY, allowP2p: false, maxHeight: 1080, stop: { kind: "off" }, lastCheckedAt: null, lastGrabbed: null, grabbedCount: 0, grabbedKeys: [], nextAirDate: null, imdbId: null, lastError: null, ...more });
const post = (s, path, body = {}) => s.call(`/api/${path}`, { method: "POST", body });
const items = async (s) => (await s.call("/api/saved")).json.items.sort((a, b) => a.episode - b.episode);
const rulesOf = (s) => JSON.parse(s.app.store.get(RULES).value);
const put = (s, value, name = RULES) => s.app.store.write(name, JSON.stringify(value), s.app.store.get(name)?.rev ?? 0, "page");
const settled = (list) => list.every((i) => ["done", "error"].includes(i.status)) && list;
async function until(good, seconds = 20) {
  for (const ends = Date.now() + seconds * 1000; ; await wait(30)) {
    const value = await good();
    if (value) return value;
    if (Date.now() > ends) assert.fail("It did not come.");
  }
}
async function start(t, w, { rules = [rule()], on = true, ...options } = {}) {
  const s = await serve(t, { env: w.env, ...options });
  s.cookie = await s.enter();
  if (rules) await put(s, rules);
  if (on) {
    await post(s, "episodes/ways", { ways: w.ways });
    await post(s, "episodes/on", { on: true });
  }
  return s;
}

test("with no page open, what came out since the rule was made is saved once", async (t) => {
  const w = await world(t);
  const s = await start(t, w);
  await s.app.episodes.look();
  const done = await until(async () => settled(await items(s)));
  assert.deepEqual(done.map((i) => [i.status, i.metaId, i.title, i.season, i.episode, i.subtitle, i.streamLabel]), [
    ["done", "tt77", "Demo Show", 1, 2, "S1 · E02 · Two", "1080p · two"],
    ["done", "tt77", "Demo Show", 1, 3, "S1 · E03 · Three", "1080p · two"],
  ]);
  const [after] = rulesOf(s);
  assert.deepEqual(after.grabbedKeys, ["tt77:S1E2", "tt77:S1E3"]);
  assert.deepEqual([after.grabbedCount, after.lastGrabbed, after.lastError], [2, "S1E3", null]);
  assert.ok(after.lastCheckedAt > Date.now() - 60_000 && after.nextAirDate > Date.now());
  // Taken off by the owner: it does not come back.
  await post(s, "saved/remove", { id: done[0].id });
  await s.app.episodes.look(true);
  assert.equal((await items(s)).length, 1);
  assert.equal((await s.call("/api/episodes")).json.last.episode, 3);
});

test("nothing is asked or saved while it is off, a page is open, or the owner's rules say no", async (t) => {
  const w = await world(t);
  const s = await start(t, w, { on: false });
  assert.equal((await s.call("/api/episodes")).json.on, false, "off until the owner switches it on");
  await post(s, "episodes/ways", { ways: w.ways });
  await s.app.episodes.look(true);
  assert.deepEqual(w.log, []);
  await post(s, "episodes/on", { on: true });
  const { ticket } = (await s.call("/api/state")).json;
  const page = await connect(s, { cookie: s.cookie, ticket });
  await s.app.episodes.look(true);
  assert.deepEqual(w.log, [], "an open page follows the rules by itself");
  await new Promise((resolve) => page.ws.once("close", resolve).close());
  await wait(100);
  await put(s, { enabled: false, intervalMinutes: 15 }, `${RULES}.schedule`);
  await s.app.episodes.look(true);
  assert.deepEqual(w.log, [], "checks are switched off under Downloads");
  await put(s, { enabled: true, intervalMinutes: 15 }, `${RULES}.schedule`);
  for (const list of [[], [rule({ askFirst: true })], [rule({ lastCheckedAt: Date.now() - 5 * 60_000 })]]) {
    await put(s, list);
    await s.app.episodes.look();
    assert.deepEqual(w.log, []);
  }
  await s.app.episodes.look(true);
  assert.equal((await items(s)).length, 2);
});

test("a rule that is taken away in the middle stays away and saves nothing more", async (t) => {
  const w = await world(t);
  const s = await start(t, w);
  let gone;
  w.rules.streams = (_, n) => {
    gone ??= put(s, []);
    return [{ url: `${w.url}/e${n}.mkv` }];
  };
  await s.app.episodes.look();
  await gone;
  assert.ok(gone);
  assert.deepEqual([await items(s), rulesOf(s)], [[], []]);
});

test("a restart in the middle goes on where it was", async (t) => {
  const w = await world(t);
  w.rules.slow = true;
  const data = await folder(t);
  const one = await start(t, w, { data });
  void one.app.episodes.look();
  await until(async () => (await items(one)).some((i) => i.receivedBytes > 1_000_000));
  await one.close();
  assert.ok(!(await readFile(join(data, "episodes.bin"))).includes("very-secret"), "add-on addresses are kept sealed");
  w.rules.slow = false;
  const two = await start(t, w, { data, rules: null, on: false });
  assert.equal((await two.call("/api/episodes")).json.on, true, "the switch is remembered");
  await two.app.episodes.look(true);
  const done = await until(async () => (await items(two)).length === 2 && settled(await items(two)));
  assert.deepEqual(done.map((i) => [i.episode, i.status]), [[2, "done"], [3, "done"]]);
  assert.deepEqual(rulesOf(two)[0].grabbedKeys.sort(), ["tt77:S1E2", "tt77:S1E3"]);
});

test("two that each fit but not together: one is saved, the other waits for room", async (t) => {
  const w = await world(t);
  const s = await start(t, w, { env: { ...w.env, HARBOR_TEST_SAVED_BYTES: "15000000" } });
  await s.app.episodes.look();
  const all = await until(async () => settled(await items(s)));
  assert.deepEqual(all.map((i) => [i.episode, i.status]), [[2, "done"]]);
  assert.deepEqual([rulesOf(s)[0].lastError, rulesOf(s)[0].grabbedCount], ["no room on the server", 1]);
});

test("a disk that fills up on the way does not use up the tries", async (t) => {
  const w = await world(t);
  w.rules.noSize = true;
  const data = await folder(t);
  const s = await start(t, w, { data, env: { ...w.env, HARBOR_TEST_SAVED_BYTES: "15000000" } });
  await s.app.episodes.look();
  const all = await until(async () => settled(await items(s)));
  assert.ok(all.some((i) => i.status === "error" && /space/.test(i.error)));
  for (let n = 0; n < 5; n += 1) {
    await s.app.episodes.look(true);
    await until(async () => settled(await items(s)));
  }
  await s.close();
  // More room: the same episode, with a fresh address.
  const two = await start(t, w, { data, rules: null, on: false });
  await two.app.episodes.look(true);
  await until(async () => (await items(two)).length === 2 && (await items(two)).every((i) => i.status === "done"));
  assert.equal(rulesOf(two)[0].grabbedCount, 2);
});

test("no room at all: nothing is fetched and the rule says why", async (t) => {
  const w = await world(t);
  const s = await start(t, w, { rules: [rule({ stop: { kind: "count", value: 1 } })], env: { ...w.env, HARBOR_TEST_SAVED_BYTES: String(VIDEO.length) } });
  await s.app.episodes.look();
  await until(async () => (await items(s))[0]?.status === "done");
  await put(s, [{ ...rulesOf(s)[0], stop: { kind: "off" } }]);
  await s.app.episodes.look(true);
  assert.equal((await items(s)).length, 1);
  assert.equal(rulesOf(s)[0].lastError, "no room on the server");
});

test("a stand-in, a page and a closed address are passed over for the next source", async (t) => {
  const w = await world(t);
  const s = await start(t, w, { rules: [rule({ stop: { kind: "count", value: 1 } })] });
  w.rules.streams = (addon, n) => (addon === "one" ? [{ name: "1080p", url: `${w.url}/e-short.mkv` }, { name: "1080p", url: `${w.url}/gone` }, { name: "1080p", url: "http://127.0.0.1:9/e.mkv" }, { name: "720p", url: `${w.url}/e${n}.mkv` }] : []);
  await s.app.episodes.look();
  assert.deepEqual((await items(s)).map((i) => [i.episode, i.streamLabel]), [[2, "720p · one"]], "and one is enough for this rule");
  const strict = await start(t, w, { env: { HARBOR_TEST_CINEMETA: w.url } });
  w.log.length = 0;
  await strict.app.episodes.look();
  assert.deepEqual(w.log, [], "the owner did not allow this home address");
  assert.equal(rulesOf(strict)[0].lastError, "couldn't load episodes");
});

test("only what the server can fetch by itself is ranked, best first", () => {
  const url = "https://a.example/x.mkv";
  const pick = (streams, profiles = []) => rank(streams.map((s) => s && { from: "a", ...s }), { rule: rule(), profiles, season: 1, episode: 2 }).map((s) => s.height);
  const no = [
    { infoHash: "a".repeat(40) }, { url, infoHash: "a".repeat(40) }, { ytId: "x" }, { url: "ftp://a/x" }, { url: "https://a.example/x.m3u8?a=1" }, { url, name: "[RD download] 1080p" },
    { url, behaviorHints: { filename: "Sample.mkv" } }, { url, behaviorHints: { videoSize: 5_000_000 } }, { url, title: "Show S01E03 1080p" }, { url, title: "Show S01E02-E10 1080p" }, { url, name: "2160p" }, null,
  ];
  assert.deepEqual(pick(no), []);
  assert.deepEqual(pick([{ url }, { url, name: "720p" }, { url, title: "Show.S01E02.1080p" }]), [1080, 720, 480]);
  const profiles = [{ id: "p", scope: "automatic", conditions: [{ id: "1", kind: "prefer", value: "x265" }, { id: "2", kind: "block", value: "CAM" }] }];
  assert.deepEqual(pick([{ url, title: "1080p CAM" }, { url, title: "1080p x264" }, { url, title: "720p x265" }], profiles), [720, 1080]);
});

test("the add-on list is read with care", async (t) => {
  const w = await world(t);
  const s = await start(t, w, { on: false });
  assert.equal((await s.call("/api/episodes", { cookie: "" })).status, 401);
  assert.equal((await post(s, "episodes/ways", { ways: "x" })).status, 400);
  assert.equal((await post(s, "episodes/on", { on: 1 })).status, 400);
  await post(s, "episodes/ways", { ways: [null, {}, { name: "a", stream: { address: "file:///{type}/{id}" } }, w.ways[0]] });
  const { json } = await s.call("/api/episodes");
  assert.equal(json.addons, 1);
  assert.ok(!JSON.stringify(json).includes("very-secret"));
});

test("a rule until the season ends keeps to its season, and the server notes which one that is", async (t) => {
  const w = await world(t);
  const s = await start(t, w, { rules: [rule({ stop: { kind: "seasonEnd" } })] });
  await s.app.episodes.look(true);
  await until(async () => (await items(s)).length === 2 && settled(await items(s)));
  assert.deepEqual(rulesOf(s)[0].stop, { kind: "seasonEnd", season: 1 });
  const over = await start(t, w, { rules: [rule({ episodes: "all", stop: { kind: "seasonEnd", season: 3 } })] });
  await over.app.episodes.look(true);
  assert.deepEqual(await items(over), [], "the app chose another season");
  assert.deepEqual(rulesOf(over)[0].stop, { kind: "seasonEnd", season: 3 });
});
