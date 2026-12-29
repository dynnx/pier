// What was read or chosen without a connection stays until AniList has it (BUG 380).
import assert from "node:assert/strict";
import test from "node:test";
import "./helpers/picker-dom.tsx";

const { setSession } = await import("../src/lib/anilist/session.ts");
const tracking = await import("../src/lib/ebook/tracking.ts");

const book = (id: number) => ({ id: `anilist:${id}`, anilistId: id }) as never;
const media = (id: number) => ({
  id,
  title: { english: `Novel ${id}`, romaji: null, native: null },
  coverImage: { extraLarge: null, large: null },
  genres: [],
  format: "NOVEL",
});
const on = (id: number) => ({ id: id * 10, status: "CURRENT", progress: 3, progressVolumes: 1 });

function answering() {
  setSession({
    accessToken: "made-up",
    createdAt: Date.now(),
    expiresAt: Date.now() + 1e9,
    userId: 1,
    userName: "reader",
  } as never);
  globalThis.fetch = window.fetch = (async (_: unknown, init?: RequestInit) => {
    const { query } = JSON.parse(String(init?.body)) as { query: string };
    if (query.includes("MediaListCollection"))
      return Response.json({
        data: {
          MediaListCollection: {
            lists: [
              {
                status: "CURRENT",
                isCustomList: false,
                entries: [7, 8].map((id) => ({ ...on(id), media: media(id) })),
              },
            ],
          },
        },
      });
    return Response.json({ data: { Media: { mediaListEntry: on(7) } } });
  }) as typeof fetch;
}

test("AniList's older answer doesn't replace a change that still waits", async () => {
  setSession(null);
  await tracking.saveEBookTracking(book(7), { status: "COMPLETED", progress: 12 });
  assert.equal(tracking.getEBookTracking("anilist:7").sync, "pending");
  answering();

  assert.equal((await tracking.fetchEBookTracking(book(7))).progress, 12);
  const groups = await tracking.fetchEBookListCollection(1);
  const shown = groups.map((group) => [
    group.status,
    group.entries.map((one) => [one.ebook.id, one.tracking.progress, one.tracking.sync]),
  ]);
  assert.deepEqual(shown, [
    ["COMPLETED", [["anilist:7", 12, "pending"]]],
    ["CURRENT", [["anilist:8", 3, "synced"]]],
  ]);
  const held = tracking.getEBookTracking("anilist:7");
  assert.deepEqual([held.status, held.progress, held.sync], ["COMPLETED", 12, "pending"]);
});
