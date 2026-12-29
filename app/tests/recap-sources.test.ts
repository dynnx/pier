import "./_localstorage-stub.ts";
import assert from "node:assert/strict";
import test from "node:test";
import { chosenLines, tellWholeStory } from "../src/lib/recap/ai.ts";
import { recapRows } from "../src/lib/recap/build.ts";
import { lastSeenAt, recapEntries } from "../src/lib/recap/load.ts";
import { findGoing } from "../src/components/recap/use-recap.ts";
import { saveResumeMs } from "../src/lib/resume.ts";

const part = (episode: number, text: string) => ({
  season: 1,
  episode,
  absolute: null,
  title: null,
  still: null,
  lines: [text],
});
const list = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ season: 1, episode: i + 1, name: `n${i}` }));

test("anime: earlier seasons that were watched, and one more after the last", async () => {
  const chain = ["kitsu:1", "kitsu:2", "kitsu:3", "kitsu:4", "kitsu:5"];
  const run = (id: string, seen: string[]) =>
    recapEntries(id, {
      list: async () => list(3),
      previous: async (x) => (chain.indexOf(x) > 0 ? { id: chain[chain.indexOf(x) - 1] } : null),
      next: async (x) => (chain[chain.indexOf(x) + 1] ? { id: chain[chain.indexOf(x) + 1] } : null),
      seen: (x) => seen.includes(x),
    }).then((entries) => entries.map((e) => e.id));
  assert.deepEqual(await run("kitsu:3", ["kitsu:1", "kitsu:2"]), [
    "kitsu:1",
    "kitsu:2",
    "kitsu:3",
    "kitsu:4",
  ]);
  assert.deepEqual(await run("kitsu:1", ["kitsu:1", "kitsu:2"]), ["kitsu:1", "kitsu:2", "kitsu:3"]);
  assert.deepEqual(await run("tt1", []), ["tt1"]);
});

test("a chain that turns in a circle, and lists that fail", async () => {
  const entries = await recapEntries("kitsu:1", {
    list: async () => {
      throw new Error("offline");
    },
    previous: async () => ({ id: "kitsu:2" }),
    next: async () => ({ id: "kitsu:1" }),
    seen: () => true,
  });
  assert.deepEqual(
    entries.map((e) => [e.id, e.episodes.length]),
    [
      ["kitsu:2", 0],
      ["kitsu:1", 0],
    ],
  );
});

test("the episode that plays is found by its own number first", () => {
  const rows = recapRows(
    [
      { id: "kitsu:1", episodes: list(3) },
      {
        id: "kitsu:2",
        episodes: list(3).map((e) => ({
          ...e,
          kitsuStreamId: `kitsu:2:${e.episode}`,
          imdbSeason: 2,
          imdbEpisode: e.episode + 10,
        })),
      },
    ],
    () => true,
  );
  const at = (going: Parameters<typeof findGoing>[2]) => {
    const row = findGoing(rows, "kitsu:2", going);
    return row && `${row.id}/${row.episode}`;
  };
  assert.equal(at({ season: 9, episode: 1, kitsuStreamId: "kitsu:2:2" }), "kitsu:2/2");
  assert.equal(at({ season: 2, episode: 13, imdbSeason: 2, imdbEpisode: 13 }), "kitsu:2/3");
  assert.equal(at({ season: 1, episode: 1 }), "kitsu:2/1");
  assert.equal(at({ season: 1, episode: 9 }), null);
});

test("when it was last seen", () => {
  assert.equal(lastSeenAt(["tt77", null]), 0);
  saveResumeMs("tt77", 60_000, 1, 2, undefined, undefined, undefined, undefined, 1_700_000_000_000);
  assert.equal(lastSeenAt(["tt77", null]), 1_700_000_000_000);
});

const settings = {
  aiSearchKey: "made-up",
  aiGroqKey: "",
  aiSearchProvider: "openrouter" as const,
  aiSearchModel: "",
};
const answer = (content: string, status = 200) => {
  const sent: string[] = [];
  globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
    sent.push(String(init?.body));
    return new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status });
  }) as typeof fetch;
  return sent;
};

test("AI only points at sentences: what it writes itself never shows", async () => {
  const whole = [part(1, "One a. One b."), part(2, "Two a. Two b.")];
  const sent = answer("The hero dies in the finale! [4, 1, 99]");
  const parts = await tellWholeStory(settings, whole);
  assert.deepEqual(
    parts.map((p) => [p.episode, p.lines]),
    [
      [1, ["One a."]],
      [2, ["Two b."]],
    ],
  );
  assert.ok(!sent.join().includes("The hero"));
  answer("The hero dies in the finale!");
  await assert.rejects(tellWholeStory(settings, whole));
  answer("", 401);
  await assert.rejects(tellWholeStory(settings, whole));
});

test("AI: numbers that are none are ignored", () => {
  const lines = [{ text: "x", part: part(1, "x") }];
  assert.equal(chosenLines('[{"a":1}]', lines).length, 0);
  assert.equal(chosenLines("[1.5]", lines).length, 0);
  assert.equal(chosenLines("[0, 2, 1]", lines).length, 1);
});
