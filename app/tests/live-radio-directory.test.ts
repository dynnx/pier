import "./_localstorage-stub.ts";
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { isAdultStation, readStation, stationForChild } from "../src/lib/live-radio/stations";

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const row = (n: number, more: object = {}) => ({
  stationuuid: uuid(n),
  name: `Harbor FM ${n}`,
  url: `http://radio.example/${n}`,
  url_resolved: `https://stream.example/${n}.mp3`,
  favicon: "https://radio.example/logo.png",
  tags: "jazz,Smooth Jazz",
  countrycode: "de",
  language: "german",
  ...more,
});

let now = 1_800_000_000_000;
Date.now = () => now;
const asked: string[] = [];
let answer: (url: URL) => unknown = () => [];
globalThis.fetch = (async (input: string | URL | Request) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  asked.push(url.href);
  const body = answer(url);
  if (body instanceof Error) throw body;
  return new Response(JSON.stringify(body), { status: 200 });
}) as typeof fetch;
const servers = () => [
  { name: "three1.api.radio-browser.info" },
  { name: "one1.api.radio-browser.info" },
  { name: "two1.api.radio-browser.info" },
  { name: "evil.example" },
];

const directory = await import("../src/lib/live-radio/directory");
beforeEach(() => {
  asked.length = 0;
  now += 48 * 60 * 60_000;
});

test("a station is read, and one that can't be played is left out", () => {
  assert.deepEqual(readStation(row(1)), {
    id: uuid(1),
    name: "Harbor FM 1",
    url: "https://stream.example/1.mp3",
    logo: "https://radio.example/logo.png",
    country: "DE",
    language: "german",
    tags: ["jazz", "smooth jazz"],
  });
  assert.equal(readStation(row(1, { url_resolved: "" }))?.url, "http://radio.example/1");
  assert.equal(readStation(row(1, { favicon: "http://radio.example/a.png" }))?.logo, "");
  for (const bad of [
    null,
    "x",
    row(1, { stationuuid: "1" }),
    row(1, { name: " " }),
    row(1, { url: "file:///etc/passwd", url_resolved: "javascript:alert(1)" }),
  ])
    assert.equal(readStation(bad), null);
});

test("a station can't lead into the home", () => {
  for (const home of [
    "http://192.168.1.1/a",
    "http://localhost:80/a",
    "http://nas.local/a",
    "http://[::1]/a",
    "http://router/a",
    "http://fritz.box/a",
  ])
    assert.equal(readStation(row(1, { url: home, url_resolved: home })), null, home);
});

test("a child's profile gets music, not talk, not grown-up things, not the unknown", () => {
  const ok = (name: string, ...tags: string[]) => stationForChild({ name, tags });
  assert.ok(ok("Harbor Jazz", "jazz"));
  assert.ok(ok("Hits", "adult contemporary", "hits"));
  assert.ok(ok("Kinderradio", "kinder"));
  assert.ok(!ok("Harbor FM"), "says nothing about itself");
  assert.ok(!ok("Harbor FM", "local"), "says nothing known");
  assert.ok(!ok("Harbor", "pop", "news"));
  assert.ok(!ok("Harbor", "talk radio"));
  assert.ok(!ok("Politics now", "rock"));
  assert.ok(!ok("Uncensored rap", "hip hop", "hits"));
  assert.ok(!ok("Rock 18+", "rock"));
  assert.ok(!ok("Sexy lounge", "lounge", "music"));
  assert.ok(isAdultStation({ name: "Harbor", tags: ["porn"] }));
  assert.ok(!isAdultStation({ name: "Harbor", tags: ["adult contemporary"] }));
});

test("only servers of the directory are asked, and the list is kept for a day", async () => {
  answer = (url) => (url.pathname === "/json/servers" ? servers() : [row(1)]);
  const first = await directory.searchStations({ name: "a" });
  assert.equal(first.stations.length, 1);
  assert.equal(first.more, false);
  await directory.searchStations({ name: "b" });
  await directory.searchStations({ name: "b" });
  assert.equal(asked.filter((url) => url.endsWith("/json/servers")).length, 1);
  assert.equal(asked.length, 3, "the same question is asked once");
  for (const url of asked.slice(1))
    assert.match(url, /^https:\/\/(one1|two1|three1)\.api\.radio-browser/);
});

test("when a server fails the next one is asked, and when all fail that is said", async () => {
  let failed = "";
  answer = (url) => {
    if (url.pathname === "/json/servers") return servers();
    failed ||= url.hostname;
    return url.hostname === failed ? new Error("down") : [row(2)];
  };
  assert.equal((await directory.searchStations({ name: "c" })).stations[0].id, uuid(2));
  answer = (url) => (url.pathname === "/json/servers" ? servers() : new Error("down"));
  await assert.rejects(directory.searchStations({ name: "d" }));
  answer = (url) => (url.pathname === "/json/servers" ? servers() : [row(3)]);
  assert.equal((await directory.searchStations({ name: "d" })).stations.length, 1, "asks again");
});

test("a search says what is wanted and nothing about the person", async () => {
  answer = (url) => (url.pathname === "/json/servers" ? servers() : []);
  await directory.searchStations(
    { name: " Kiel ", country: "DE", language: "german", kind: "hiphop" },
    2,
  );
  const query = Object.fromEntries(new URL(asked.at(-1)!).searchParams);
  assert.deepEqual(query, {
    hidebroken: "true",
    order: "clickcount",
    reverse: "true",
    limit: "60",
    offset: "120",
    name: "Kiel",
    countrycode: "DE",
    language: "german",
    languageExact: "true",
    tag: "hip",
  });
});

test("a full page says there is more, whatever was left out of it", async () => {
  answer = (url) =>
    url.pathname === "/json/servers"
      ? servers()
      : Array.from({ length: 60 }, (_, n) => row(n, n < 5 ? { tags: "porn" } : {}));
  const page = await directory.searchStations({ name: "full" });
  assert.equal(page.stations.length, 55);
  assert.equal(page.more, true);
});

test("saved stations are asked for together", async () => {
  answer = (url) =>
    url.pathname === "/json/servers"
      ? servers()
      : url.searchParams
          .get("uuids")!
          .split(",")
          .map((id) => row(1, { stationuuid: id }));
  const found = await directory.stationsById([
    ...Array.from({ length: 70 }, (_, n) => uuid(n)),
    uuid(1),
    "../../evil",
  ]);
  assert.equal(found.length, 70);
  assert.equal(asked.filter((url) => url.includes("byuuid")).length, 2);
});

test("what is made for grown-ups is kept out for everybody, in other words too", () => {
  const adult = (name: string, ...tags: string[]) => isAdultStation({ name, tags });
  for (const tag of ["18+", "adults only", "adult only", "sex", "érotique", "порно", "Erotica"])
    assert.ok(adult("Harbor", tag), tag);
  assert.ok(adult("Radio 18+"));
  assert.ok(!adult("Essex Sound", "adult hits", "rock"));
  assert.ok(!adult("Sex Pistols Radio", "punk"));
});

test("talk in other languages is not for a child, and music by other names is", () => {
  const ok = (name: string, ...tags: string[]) => stationForChild({ name, tags });
  for (const tag of [
    "notícias",
    "новости",
    "wiadomości",
    "haber",
    "infos",
    "football",
    "futebol",
    "religión",
    "sermons",
    "política",
    "election",
    "current affairs",
    "interviews",
    "npr",
    "cannabis",
    "bdsm",
  ])
    assert.ok(!ok("Harbor", "music", tag), tag);
  assert.ok(!ok("Fuck FM", "rock"));
  for (const tag of ["techno", "metal", "k-pop", "edm", "музыка", "müzik", "音楽"])
    assert.ok(ok("Harbor", tag), tag);
});

test("a name of invisible characters is no name", () => {
  assert.equal(readStation(row(1, { name: "\u200b\u2060\u200e" })), null);
});

test("a directory that never answers is given up soon", async () => {
  answer = (url) =>
    url.pathname === "/json/servers" ? servers() : ((now += 6_000), new Error("slow"));
  await assert.rejects(directory.searchStations({ name: "slow" }));
  assert.ok(asked.filter((url) => url.includes("/search")).length <= 2, "twelve seconds in all");
});
