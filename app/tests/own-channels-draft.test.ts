import "./_localstorage-stub.ts";
import assert from "node:assert/strict";
import test from "node:test";
import type { LookUp, Title } from "../src/lib/own-channels/build.ts";
import { channelOf, draftOf, withMore } from "../src/lib/own-channels/draft.ts";
import { slotAt } from "../src/lib/own-channels/schedule.ts";

const NOW = Date.UTC(2026, 11, 26, 20, 0);
const film = (id: string): Title => ({ id, type: "movie", name: `Film ${id}` });
const look = (known: string[]): LookUp => ({
  meta: async (id) =>
    known.includes(id) ? { id, type: "movie", name: `Film ${id}`, runtime: "100 min" } : null,
  counts: async () => [],
  season: async () => [],
  all: async () => [],
});
const fresh = { id: "one", seed: 7 };
const draft = (titles: Title[]) => ({ ...draftOf(null, " Night "), titles });

test("a new channel starts at the beginning of a title", async () => {
  const made = await channelOf(
    draft([film("tt1"), film("tt2")]),
    null,
    fresh,
    look(["tt1", "tt2"]),
    () => NOW,
  );
  assert.equal(made.channel?.name, "Night");
  assert.equal(made.channel?.count, false);
  assert.equal(slotAt(made.channel!, NOW)?.start, NOW);
});

test("a new name leaves the running programme alone", async () => {
  const { channel } = await channelOf(
    draft([film("tt1"), film("tt2"), film("tt3")]),
    null,
    fresh,
    look(["tt1", "tt2", "tt3"]),
    () => NOW,
  );
  const later = NOW + 5 * 3_600_000;
  const renamed = await channelOf(
    { ...draftOf(channel, ""), name: "Day" },
    channel,
    fresh,
    look([]),
    () => later,
  );
  assert.equal(renamed.channel?.name, "Day");
  assert.deepEqual(slotAt(renamed.channel!, later + 1), slotAt(channel!, later + 1));
});

test("without any title there is no channel", async () => {
  assert.equal((await channelOf(draft([]), null, fresh, look([]), () => NOW)).channel, null);
});

test("films and shows of a genre come in turn, each once", () => {
  const got = withMore([film("a")], [film("b"), film("a")], [film("c"), film("d")]);
  assert.deepEqual(
    got.map((title) => title.id),
    ["a", "b", "c", "d"],
  );
});
