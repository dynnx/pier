// Live TV, "On now": which programmes lead, how a channel is called, and what stays away.
import assert from "node:assert/strict";
import test from "node:test";
import {
  channelKind,
  channelLabel,
  forChild,
  gamesToday,
  gather,
  indexKinds,
  isJunk,
  keepLead,
  kindRows,
  laterOn,
  needsCountry,
  onceEach,
  pickLead,
  playing,
  startingSoon,
  type Listed,
} from "../src/lib/iptv/on-now.ts";
import type { EpgProgram, IptvChannel } from "../src/lib/iptv/types.ts";

const MIN = 60_000;
const NOW = new Date(2026, 11, 26, 19, 30).getTime();
let made = 0;
const channel = (name: string, more: Partial<IptvChannel> = {}): IptvChannel => ({
  id: `s::${(made += 1)}`,
  tvgId: null,
  name,
  logo: null,
  group: null,
  url: `http://made.test/${made}`,
  catchupSource: null,
  durationSec: null,
  attrs: {},
  ...more,
});
const show = (title: string, from: number, to: number, more: Partial<EpgProgram> = {}): EpgProgram => ({
  channelTvgId: "",
  title,
  description: null,
  startMs: NOW + from * MIN,
  endMs: NOW + to * MIN,
  category: null,
  iconUrl: null,
  ...more,
});
const listed = (name: string, programmes: EpgProgram[] = [], more: Partial<Listed> = {}, ch: Partial<IptvChannel> = {}): Listed => {
  const made = channel(name, ch);
  return { channel: made, label: channelLabel(made), kind: channelKind(made), mine: false, programmes, ...more };
};
const now = (...list: Listed[]) => list.map((item) => playing(item, NOW));
const name = (raw: string, more: Partial<IptvChannel> = {}) => channelLabel(channel(raw, more));

test("a channel is called what people call it", () => {
  const espn = name("ESPN (United States) (432p)");
  assert.deepEqual([espn.name, espn.quality, espn.country?.code], ["ESPN", "432p", "US"]);
  assert.equal(name("US: Harbor One FHD").name, "Harbor One");
  assert.equal(name("|UK| Harbor One ᴴᴰ").name, "Harbor One");
  assert.equal(name("|UK| Harbor One ᴴᴰ").quality, "HD");
  assert.equal(name("DE - Küstenkanal HEVC").name, "Küstenkanal");
  assert.equal(name("Harbor One (720p) [Geo-blocked]").limited, true);
  assert.equal(name("Harbor One (720p) [Not 24/7]").name, "Harbor One");
  assert.equal(name("## Harbor One ##").name, "Harbor One");
});

test("what belongs to the name stays", () => {
  for (const raw of ["Harbor One (East)", "It Takes Two", "No Limits TV", "America Today", "قناة الميناء", "Kanal 4", "France 24", "HD", "24/7 Boats"])
    assert.equal(name(raw).name, raw);
});

test("the country comes from the name, the group or the guide id, and shows only to tell two apart", () => {
  assert.equal(name("ESPN", { tvgId: "ESPN.nl@SD" }).country?.code, "NL");
  const list = [listed("ESPN (United States)"), listed("ESPN (Netherlands)"), listed("Harbor One (Canada)")];
  assert.deepEqual([...needsCountry(list)], ["ESPN"]);
});

test("equal channels show once, with the best stream, and what someone watches wins", () => {
  const low = listed("ESPN (United States) (432p)", [show("Game", -10, 20)]);
  const high = listed("ESPN (United States) (1080p)");
  const blocked = listed("ESPN (United States) (2160p) [Geo-blocked]");
  const other = listed("ESPN (Netherlands) (360p)");
  const once = onceEach([low, blocked, high, other]);
  assert.deepEqual(once.map((item) => item.channel.id), [high.channel.id, other.channel.id]);
  assert.equal(once[0].programmes.length, 1);
  assert.equal(onceEach([high, { ...low, mine: true }])[0].channel.id, low.channel.id);
});

test("the lead is a programme, never a channel in front of one", () => {
  const items = now(
    listed("Sign Only", [], { mine: true }),
    listed("Harbor News", [show("Evening News", -5, 25)], { kind: "news" }),
    listed("Harbor Movies", [show("The Long Tide", -30, 60, { iconUrl: "http://made.test/p.jpg" })], { kind: "movies" }),
  );
  const lead = pickLead(items, NOW, 3);
  assert.deepEqual(lead.map((item) => item.label.name), ["Harbor Movies", "Harbor News", "Sign Only"]);
});

test("one channel name and one programme only once on top", () => {
  const items = now(
    listed("ESPN (United States)", [show("Game A", -5, 90)]),
    listed("ESPN (Netherlands)", [show("Game B", -5, 90)]),
    listed("Harbor Sports", [show("Game A", -5, 90)]),
    listed("Harbor Movies", [show("The Long Tide", -30, 60)], { kind: "movies" }),
  );
  const names = pickLead(items, NOW, 6).map((item) => item.label.name);
  assert.equal(names.filter((n) => n === "ESPN").length, 1);
  assert.equal(names.length, 2);
});

test("a guide that says nothing is no programme", () => {
  for (const title of ["No information", "TBA", "To Be Announced", "Harbor One", "...", "", "Keine Informationen"])
    assert.equal(now(listed("Harbor One (1080p)", [show(title, -5, 25)]))[0].current, null, title);
  for (const title of ["Unknown Waters", "Program der Woche", "برنامج المساء", "1917"])
    assert.ok(now(listed("Harbor One", [show(title, -5, 25)]))[0].current, title);
});

test("a day-long entry shows no bar, and does not lead", () => {
  const items = now(
    listed("Boats", [show("Boats all day", -600, 800)]),
    listed("Harbor One", [show("Quiz", -5, 25)]),
  );
  assert.equal(items[0].progress, null);
  assert.equal(pickLead(items, NOW, 1)[0].label.name, "Harbor One");
});

test("a wrong clock leaves no programme and invents none", () => {
  const item = playing(listed("Harbor One", [show("Quiz", -5, 25)]), NOW + 400 * 86_400_000);
  assert.deepEqual([item.current, item.next, item.progress], [null, null, null]);
});

test("the top stays while its programme runs and moves on when it ends", () => {
  const a = listed("Harbor One", [show("Quiz", -5, 25), show("Film", 25, 90)]);
  const b = listed("Harbor Two", [show("Drama", -5, 60)]);
  const c = listed("Harbor Three", [show("Boats", -5, 60, { iconUrl: "x" })]);
  const first = pickLead(now(a, b), NOW, 2);
  assert.equal(first[0].current?.title, "Quiz");
  const richer = now(a, b, c);
  assert.equal(keepLead(first, pickLead(richer, NOW, 2), richer)[0].current?.title, "Quiz");
  const later = NOW + 26 * MIN;
  const after = [a, b, c].map((item) => playing(item, later));
  const next = keepLead(first, pickLead(after, later, 2), after);
  assert.notEqual(next[0].current?.title, "Quiz");
  assert.equal(new Set(next.map((item) => item.channel.id)).size, next.length);
});

test("a channel that leads without a programme gives way when the guide arrives", () => {
  const a = listed("Harbor One");
  const before = pickLead(now(a), NOW, 1);
  const items = now({ ...a }, listed("Harbor Two", [show("Drama", -5, 60)]));
  assert.equal(keepLead(before, pickLead(items, NOW, 1), items)[0].current?.title, "Drama");
});

test("rows go by the programme, not by its channel, and small ones join the last row", () => {
  const items = now(
    ...["A", "B", "C"].map((n) => listed(`Movies ${n}`, [show(`Film ${n}`, -5, 60)])),
    listed("Movies D", [show("Reef", -5, 60, { category: "Documentary" })]),
    listed("Movies E"),
  );
  const rows = kindRows(items);
  assert.deepEqual(rows.map((row) => [row.kind, row.items.length]), [["movies", 3], ["other", 1]]);
});

test("starting soon: within the hour, in order, and not a repeat of what is on", () => {
  const items = now(
    listed("One", [show("Quiz", -5, 25), show("Film", 25, 90)]),
    listed("Two", [show("Quiz 2", -5, 10), show("Drama", 10, 90)]),
    listed("Three", [show("Boats", -5, 15), show("Boats", 15, 90)]),
    listed("Four", [show("Late", -5, 70), show("Later", 70, 90)]),
  );
  assert.deepEqual(startingSoon(items, NOW, 8).map((soon) => soon.programme.title), ["Drama", "Film"]);
  assert.deepEqual(laterOn(items[0], NOW, 5).map((p) => p.title), ["Film"]);
});

test("found by the break test: names, merging, adult, pieces of a guide", () => {
  for (const raw of ["WWE Raw", "Monday Night Raw", "India - A Love Story", "NO - LIMIT", "France: 24"])
    assert.equal(name(raw).name, raw);
  assert.equal(name("DE • Kanal Eins").name, "Kanal Eins");
  assert.equal(name("Harbor One HD RAW").name, "Harbor One");
  // Local stations share a name; neither may show the other's programme.
  const ny = listed("ABC (720p)", [show("NY News", -5, 25)], {}, { tvgId: "WABC.us" });
  const la = listed("ABC (1080p)", [], {}, { tvgId: "KABC.us" });
  assert.deepEqual(onceEach([ny, la]).map((i) => i.channel.id), [ny.channel.id]);
  assert.equal(onceEach([ny, { ...la, programmes: [show("LA News", -5, 25)] }]).length, 2);
  assert.equal(onceEach([listed("A&E"), listed("AE")]).length, 2);
  assert.equal(onceEach([listed("CNN"), listed("US: CNN HD")]).length, 1);
  for (const junk of ["Adultos", "ADULT_18", "XXX_VOD", "Взрослые", "Playboy TV"]) assert.ok(isJunk(junk), junk);
  for (const fine of ["Adult Swim", "Sex Education 24/7", "Middlesex", "Channel 118+"]) assert.ok(!isJunk(fine), fine);
  assert.ok(now(listed("X", [show("No Guide Dogs", -5, 25)]))[0].current);
  const bare = Array.from({ length: 9 }, (_, i) => listed(`Bare ${i}`));
  const first = now({ ...bare[0], programmes: [show("Quiz", -5, 25)] }, ...bare.slice(1));
  const lead = pickLead(first, NOW, 9);
  const all = [...first, ...now(...Array.from({ length: 20 }, (_, i) => listed(`Full ${i}`, [show(`Show ${i}`, -5, 25)])))];
  const kept = keepLead(lead, pickLead(all, NOW, 9), all);
  assert.equal(kept.filter((item) => item.current).length, 9);
  assert.equal(kept[0].current?.title, "Quiz");
});

test("old entries of forty channels do not hide the one that is on", () => {
  const list = Array.from({ length: 60 }, (_, i) => channel(`Sports ${i}`, { group: "Sports", tvgId: `s${i}` }));
  const out = gather({ index: indexKinds(list), mine: [], hasGuide: () => true, now: NOW, programmesOf: (ch) => [ch.tvgId === "s59" ? show("Cup", -5, 25) : show("Old", -90, -30)] });
  assert.ok(out.some((item) => playing(item, NOW).current?.title === "Cup"));
});

test("a child's profile never shows what is not for children", () => {
  const items = now(
    listed("Kids One", [show("The Haunting", -5, 25, { category: "Horror" })]),
    listed("Kids Two", [show("Bunny", -5, 25), show("Saw", 25, 90, { category: "Movie" })]),
    listed("Junior Doctors", [show("Ward 6", -5, 25)]),
  );
  const mine = forChild(items);
  assert.deepEqual(mine.map((item) => item.current?.title), ["Bunny"]);
  assert.deepEqual(startingSoon(mine, NOW, 5), []);
  assert.deepEqual(laterOn(mine[0], NOW, 5), []);
});

test("a child's profile is offered only children's programmes", () => {
  const items = now(
    listed("Kids One", [show("Bunny", -5, 25)]),
    listed("Kids Two", [show("Horror Night", -5, 25, { category: "Movie" })]),
    listed("Movies", [show("Film", -5, 25)]),
  );
  assert.deepEqual(forChild(items).map((item) => item.current?.title), ["Bunny"]);
});

test("adult channels never reach the page, not even a favorite", () => {
  const list = [
    channel("Red Room XXX", { group: "Movies", tvgId: "a" }),
    channel("Night", { group: "Adult 18+", tvgId: "b" }),
    channel("Middlesex TV", { group: "Movies", tvgId: "c" }),
  ];
  const out = gather({
    index: indexKinds(list),
    mine: list,
    hasGuide: () => true,
    programmesOf: () => [show("Film", -5, 25)],
  });
  assert.deepEqual(out.map((item) => item.channel.name), ["Middlesex TV"]);
  assert.ok(isJunk("=== SPORTS ===".replace(/[A-Z ]/g, "")));
});

test("the games strip needs a game that is on or still comes today", () => {
  const game = (state: "pre" | "in" | "post", minutes: number, more = {}) => ({ state, startMs: NOW + minutes * MIN, ...more });
  assert.deepEqual(gamesToday([game("post", -120)], NOW), []);
  assert.deepEqual(gamesToday([game("pre", 60 * 24)], NOW), []);
  assert.deepEqual(gamesToday([game("in", -20, { savedAt: 1 })], NOW), []);
  const order = gamesToday([game("pre", 60), game("post", -120), game("in", -20)], NOW);
  assert.deepEqual(order.map((g) => g.state), ["in", "pre"]);
  assert.equal(gamesToday([game("pre", -900, { dateOnly: "2026-12-26" })], NOW).length, 1);
});

test("11,511 channels: a few hundred are kept, and each tick is cheap", () => {
  const list = Array.from({ length: 11_511 }, (_, i) =>
    channel(`Channel ${i} (${i % 2 ? "720p" : "1080p"})`, { group: ["Sports", "Movies", "News", "General"][i % 4], tvgId: `c${i}` }),
  );
  let started = performance.now();
  const out = gather({
    index: indexKinds(list),
    mine: [],
    hasGuide: (ch) => Number(ch.tvgId!.slice(1)) % 3 === 0,
    programmesOf: (ch) => (Number(ch.tvgId!.slice(1)) % 3 ? undefined : [show(`Show ${ch.tvgId}`, -5, 25)]),
  });
  assert.ok(out.length < 400, String(out.length));
  assert.ok(performance.now() - started < 1500);
  started = performance.now();
  kindRows(out.map((item) => playing(item, NOW)));
  assert.ok(performance.now() - started < 100);
});
