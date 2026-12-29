import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import "./_localstorage-stub.ts";
import "./_indexeddb-stub.ts";
import type { OwnChannel, OwnItem } from "../src/lib/own-channels/schedule";
import type { Json, SyncHost } from "../src/lib/tv-link/sync";

const {
  OWN_CHANNELS_KEY,
  deleteOwnChannel,
  ownChannel,
  readOwnChannels,
  saveOwnChannel,
  tidyChannel,
} = await import("../src/lib/own-channels/store");
const { ownChannelLine } = await import("../src/lib/own-channels/channel-lines");
const { isOwnChannel, slotTitle, toGuideChannel, withOwnChannels } =
  await import("../src/lib/own-channels/guide");
const { epgProgramsForChannel } = await import("../src/lib/iptv/epg-resolver");
const { slotAt } = await import("../src/lib/own-channels/schedule");
const { emptyBook, look, syncAnswer } = await import("../src/lib/tv-link/sync");
const { forgetOwnLists, ownListKey } = await import("../src/lib/own-lists");

const NOW = Date.UTC(2026, 9, 25, 0, 30);
const HOUR = 3_600_000;
const film = (id: string, m = 90, p?: string): OwnItem => ({
  i: id,
  t: "movie",
  n: `Film ${id}`,
  m,
  ...(p && { p }),
});
const make = (id = "abc123", at = NOW, items = [film("tt1"), film("tt2", 45)]): OwnChannel => ({
  id,
  name: "Evenings",
  seed: 5,
  count: false,
  source: { kind: "titles" },
  lineups: [{ since: NOW - HOUR, order: "mixed", items }],
  at,
});
const person = (id: string, extra = {}) =>
  localStorage.setItem(
    "harbor.profiles.v1",
    JSON.stringify({
      activeId: id,
      profiles: [
        { id: "p_a", isPrimary: true },
        { id: "p_b", ...extra },
      ],
    }),
  );

beforeEach(() => {
  localStorage.clear();
  person("p_a");
});

test("a channel stays after saving, and each person has their own", () => {
  assert.equal(saveOwnChannel(make(), NOW), true);
  assert.deepEqual(
    readOwnChannels().map((c) => c.id),
    ["abc123"],
  );
  person("p_b", { kid: { age: 7, parentPinHash: null } });
  assert.deepEqual(readOwnChannels(), []);
  person("p_a");
  assert.equal(readOwnChannels().length, 1);
  person("p_b");
  saveOwnChannel(make("other1"), NOW);
  forgetOwnLists("p_b");
  assert.deepEqual(readOwnChannels(), []);
});

test("broken storage gives no channels instead of an error", () => {
  saveOwnChannel(make(), NOW);
  localStorage.setItem(ownListKey(OWN_CHANNELS_KEY), "{oops");
  assert.deepEqual(readOwnChannels(), []);
});

test("there is an end to how many", () => {
  for (let i = 0; i < 12; i++) assert.equal(saveOwnChannel(make(`chan${i}`), NOW), true);
  assert.equal(saveOwnChannel(make("chan99"), NOW), false);
  assert.equal(saveOwnChannel({ ...make("chan3"), name: "New name" }, NOW), true);
  assert.equal(ownChannel("chan3")?.name, "New name");
});

test("saving keeps what runs and what comes, not what is over", () => {
  const over = { since: NOW - 9 * HOUR, order: "mixed" as const, items: [film("tt9")] };
  const coming = { since: NOW + HOUR, order: "mixed" as const, items: [film("tt8")] };
  const tidy = tidyChannel({ ...make(), lineups: [over, ...make().lineups, coming] }, NOW);
  assert.deepEqual(
    tidy.lineups.map((l) => l.items[0].i),
    ["tt1", "tt8"],
  );
});

test("a channel too big to travel gets smaller, not lost", () => {
  const long = Array.from({ length: 100 }, (_, i) =>
    film(`kitsu:${i}`, 90, `https://example.test/${"x".repeat(300)}/${i}.jpg`),
  );
  const tidy = tidyChannel(make("abc123", NOW, long), NOW);
  assert.ok(JSON.stringify(tidy).length < 24 * 1024);
  assert.ok(tidy.lineups[0].items.length >= 10);
});

test("changing a big channel loses none of its titles", () => {
  const big = (from: string) =>
    Array.from({ length: 100 }, (_, i) => ({ ...film(`${from}${i}`), n: "x".repeat(150) }));
  const coming = { since: NOW + HOUR, order: "mixed" as const, items: big("b") };
  const both = make("abc123", NOW, big("a"));
  const tidy = tidyChannel({ ...both, lineups: [...both.lineups, coming] }, NOW);
  assert.equal(tidy.lineups.at(-1)!.items.length, 100);
  assert.ok(JSON.stringify(tidy).length < 33 * 1024);
  assert.ok(slotAt(tidy, NOW), "and something runs");
});

/** Another device, with whatever it was given. */
const answer = (host: SyncHost, items: Record<string, { at: number; v: Json }>, now: number) =>
  syncAnswer(host, { v: 1, items }, now).body as unknown as {
    items: Record<string, { at: number; v: Json }>;
  };
const device = (): SyncHost => ({
  book: emptyBook(),
  lines: [ownChannelLine],
  stremio: false,
  save: () => {},
});

test("a second device gets the channel, the newest change wins and a deletion is told", () => {
  const host = device();
  saveOwnChannel(make("abc123", NOW), NOW);
  const told = answer(host, {}, NOW + 1).items["channel|abc123"];
  assert.equal(told.at, NOW);
  assert.equal((told.v as { name: string }).name, "Evenings");

  const newer = { ...make("abc123", NOW + 50), name: "Nights" };
  answer(host, { "channel|abc123": { at: NOW + 50, v: newer as unknown as Json } }, NOW + 60);
  assert.equal(ownChannel("abc123")?.name, "Nights");
  const older = { ...make("abc123", NOW + 10), name: "Old" };
  answer(host, { "channel|abc123": { at: NOW + 10, v: older as unknown as Json } }, NOW + 70);
  assert.equal(ownChannel("abc123")?.name, "Nights");

  deleteOwnChannel("abc123", NOW + 80);
  assert.equal(answer(host, {}, NOW + 90).items["channel|abc123"].v, null);
  answer(host, { "channel|abc123": { at: NOW + 60, v: newer as unknown as Json } }, NOW + 95);
  assert.equal(ownChannel("abc123"), null, "an older copy doesn't bring it back");
});

test("a deletion on another device takes it off here, but lost storage deletes nothing there", () => {
  const host = device();
  saveOwnChannel(make("abc123", NOW), NOW);
  look(host.book, host.lines, NOW + 1);
  answer(host, { "channel|abc123": { at: NOW + 5, v: null } }, NOW + 6);
  assert.deepEqual(readOwnChannels(), []);

  saveOwnChannel(make("second", NOW + 10), NOW + 10);
  look(host.book, host.lines, NOW + 11);
  localStorage.clear();
  person("p_a");
  look(host.book, host.lines, NOW + 20);
  assert.notEqual(host.book.items["channel|second"]?.v, null);
});

test("nonsense from another device is left alone", () => {
  const host = device();
  answer(host, { "channel|abc123": { at: NOW, v: { id: "zzzzzz", lineups: 4 } } }, NOW + 1);
  assert.deepEqual(readOwnChannels(), []);
});

test("the guide shows the channel with now and next, and its own time is never shifted", () => {
  const own = make();
  const guide = withOwnChannels(null, [own], NOW)!;
  const channel = toGuideChannel(own, "My channels");
  assert.equal(isOwnChannel(channel), true);
  const now = (list: { startMs: number; endMs: number }[]) =>
    list.find((p) => p.startMs <= NOW && p.endMs > NOW);
  const plain = epgProgramsForChannel(channel, guide, undefined, 0)!;
  const moved = epgProgramsForChannel(channel, guide, undefined, 5)!;
  assert.deepEqual(now(moved), now(plain));
  const slot = slotAt(own, NOW)!;
  assert.equal(now(plain)!.startMs, slot.start);
  assert.equal((now(plain) as { title?: string }).title, slotTitle(slot));
  assert.ok(plain.at(-1)!.endMs > NOW + 7 * 24 * HOUR);
});

test("the other channels keep their guide", () => {
  const other = [
    {
      channelTvgId: "one",
      title: "News",
      description: null,
      startMs: 1,
      endMs: 2,
      category: null,
      iconUrl: null,
    },
  ];
  const epg = { byChannel: new Map([["one", other]]), fetchedAt: 3 };
  const both = withOwnChannels(epg, [make()], NOW)!;
  assert.equal(both.byChannel.get("one"), other);
  assert.equal(epg.byChannel.size, 1);
  assert.equal(withOwnChannels(epg, [], NOW), epg);
});
