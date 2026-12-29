// The story order from what AniList says about sequels, and never from half an answer.
import assert from "node:assert/strict";
import test from "node:test";
import "./helpers/first-run-dom.tsx";

type Edge = [kind: string, id: number, year: number, format?: string];
let media: Record<number, Edge[] | "down"> = {};
let asked: string[] = [];
const json = (body: unknown) =>
  new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
// AniList numbers here are Kitsu's plus 1000.
globalThis.fetch = (async (input: RequestInfo, init?: RequestInit) => {
  const url = String((input as Request).url ?? input);
  const arm = url.match(/api\/ids\?source=(\w+)&id=(\d+)/);
  if (arm) {
    const kitsu = arm[1] === "kitsu" ? Number(arm[2]) : Number(arm[2]) - 1000;
    return json({ kitsu, anilist: kitsu + 1000 });
  }
  const id = JSON.parse(String(init?.body ?? "{}")).variables?.id as number;
  if (!id) throw new Error(`offline ${url}`);
  asked.push(String(id));
  const edges = media[id - 1000];
  if (edges === "down") throw new Error("offline");
  return json({
    data: {
      Media: {
        relations: {
          edges: (edges ?? []).map(([relationType, to, year, format]) => ({
            relationType,
            node: {
              id: to + 1000,
              format: format ?? "TV",
              status: "FINISHED",
              title: { english: `Part ${to}` },
              startDate: { year, month: 4, day: 1 },
            },
          })),
        },
      },
    },
  });
}) as typeof fetch;
const { animeStory } = await import("../src/lib/anilist/story.ts");
const { anilistFranchise } = await import("../src/lib/anilist/relations.ts");

test("a film from before the first season goes first; a side story has no place", async () => {
  media = {
    11: [
      ["PREQUEL", 19, 2021, "MOVIE"],
      ["SEQUEL", 12, 2023],
      ["SIDE_STORY", 15, 2022],
    ],
    12: [["PREQUEL", 11, 2020]],
    19: [["SEQUEL", 11, 2020]],
    15: [["PARENT", 11, 2020]],
  };
  await anilistFranchise(11);
  asked = [];
  assert.deepEqual(await animeStory(11), ["kitsu:19", "kitsu:11", "kitsu:12"]);
  assert.deepEqual(asked, [], "nothing is asked a second time");
});

test("the story in the order it came out needs no choice", async () => {
  media = { 21: [["SEQUEL", 22, 2023]], 22: [["PREQUEL", 21, 2020]] };
  assert.equal(await animeStory(21), null);
});

test("half an answer is no story", async () => {
  media = {
    31: [
      ["PREQUEL", 39, 2021],
      ["SEQUEL", 32, 2023],
    ],
    32: "down",
    39: [["SEQUEL", 31, 2020]],
  };
  assert.equal(await animeStory(31), null);
});

test("a series longer than Pier asks about has no story rather than half of one", async () => {
  media = { 60: [["SEQUEL", 61, 2001]] };
  for (let id = 61; id < 72; id++)
    media[id] = [
      ["PREQUEL", id - 1, 1940 + id - 1],
      ["SEQUEL", id + 1, 1940 + id + 1],
    ];
  media[60] = [
    ["SEQUEL", 61, 2001],
    ["PREQUEL", 59, 2020, "MOVIE"],
  ];
  assert.equal(await animeStory(60), null);
});
