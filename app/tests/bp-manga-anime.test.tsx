// On the TV: from an anime to its manga, and from a manga to its anime.
import assert from "node:assert/strict";
import test from "node:test";
import { act, click, find, openFirstRun } from "./helpers/first-run-dom.tsx";

const { createElement } = await import("react");
const { useBpDetailActions } = await import("../src/views/big-picture/use-bp-detail-actions.ts");
const { BpMangaTitle } = await import("../src/views/big-picture/manga/bp-manga-title.tsx");
const { getBigPictureState, enterBigPicture, popBigPicture } =
  await import("../src/lib/big-picture.tsx");
const bigPictureRoute = () => getBigPictureState().stack.at(-1)!;
enterBigPicture();
const { recordMangaProgress } = await import("../src/lib/manga-progress.ts");
const { useProfiles } = await import("../src/lib/profiles.tsx");

const blank = { coverImage: null, startDate: null };
const book = {
  ...blank,
  id: 30500,
  type: "MANGA",
  format: "MANGA",
  title: { english: "Harbor Lights" },
};
const film = {
  ...blank,
  id: 77,
  type: "ANIME",
  format: "MOVIE",
  title: { english: "Harbor Lights: The Film" },
};
const answer = async (input: unknown, init?: RequestInit) => {
  const url = decodeURIComponent(String(input));
  const json = (body: object) => new Response(JSON.stringify(body));
  const kitsu = /source=kitsu&id=(\d+)/.exec(url)?.[1];
  if (kitsu) return json({ anilist: Number(kitsu) + 1000 });
  if (!url.includes("anilist")) throw new TypeError("offline");
  const { query, variables } = JSON.parse(String(init?.body));
  if (/type: MANGA/.test(query) && /relationType/.test(query) && /Page/.test(query))
    return json({
      data: {
        Page: {
          media: [
            {
              title: { english: "Harbor Lights" },
              synonyms: [],
              relations: { edges: [{ relationType: "ADAPTATION", node: film }] },
            },
          ],
        },
      },
    });
  const edges = [{ relationType: "SOURCE", node: book }];
  return json({
    data: {
      Media: { id: variables.id, title: { english: "Harbor Lights" }, relations: { edges } },
    },
  });
};

let actions: ReturnType<typeof useBpDetailActions> = [];
let profile = "";
const never = () => {};
function Actions({ id }: { id: string | null }) {
  globalThis.fetch = answer as never;
  profile = useProfiles().activeId ?? "";
  actions = useBpDetailActions({
    meta: { id: "kitsu:1", type: "series", name: "Harbor Lights" },
    title: "Harbor Lights",
    imdbId: null,
    isSeries: true,
    onSources: never,
    onDownload: never,
    onTrailer: never,
    onRate: never,
    onLists: never,
    trackers: [],
    onTracker: never,
    animeId: id,
  });
  return null;
}
const own = { avatar: null, color: "#60a5fa", shareStremioWith: null, passwordHash: null };
const alex = { ...own, id: "alex", name: "Alex", createdAt: 1, isPrimary: true, kid: null };
const kid = { age: 9, curfewMinutes: null, parentPinHash: null };
const sam = { ...own, id: "sam", name: "Sam", createdAt: 2, isPrimary: false, kid };
const shown = async (
  Page: () => unknown,
  body: () => Promise<void>,
  { child = false, settings = {} } = {},
) => {
  const stored = {
    "harbor.profiles.v1": { profiles: [alex, sam], activeId: child ? "sam" : "alex" },
  };
  const { unmount } = await openFirstRun(settings, stored, { setup: Page as never });
  try {
    for (let i = 0; i < 8; i++) await act(() => new Promise((done) => setTimeout(done, 100)));
    await body();
  } finally {
    await unmount();
  }
};
const manga = () => actions.find((one) => one.key === "manga");

test("an anime's page offers its manga, last in the row, and opens it where it was left", () =>
  shown(
    () => createElement(Actions, { id: "kitsu:31" }),
    async () => {
      assert.equal(actions.at(-1), manga(), "it comes late, so it moves no other button");
      assert.equal(manga()?.label, "Read the Manga");
      await act(() => manga()!.onPress());
      const first = bigPictureRoute();
      assert.ok(first.kind === "manga-title" && first.listing.id === 30500 && !first.resume);
      await act(() => popBigPicture());
      await act(() =>
        recordMangaProgress(profile, {
          id: "al::30500",
          title: "Harbor Lights",
          chapterId: "x::70",
          chapterNumber: "70",
          chapterLabel: "Chapter 70",
          page: 3,
          totalPages: 20,
          updatedAt: 1,
        }),
      );
      await act(() => manga()!.onPress());
      const again = bigPictureRoute();
      assert.ok(again.kind === "manga-title" && again.resume);
    },
  ));

test("no manga for a child, with manga hidden, or on what is no anime", async () => {
  const none = async () => assert.ok(actions.length > 2 && !manga());
  await shown(() => createElement(Actions, { id: "kitsu:32" }), none, { child: true });
  await shown(() => createElement(Actions, { id: "kitsu:32" }), none, {
    settings: { navCustomization: { order: [], hidden: ["manga"] } },
  });
  await shown(() => createElement(Actions, { id: null }), none);
});

test("a manga's page leads to its anime; a comic's page doesn't", async () => {
  const page = (key: string, id: number) => () => {
    globalThis.fetch = answer as never;
    const listing = { key, id, title: "Harbor Lights", altTitles: [], genres: [] };
    return createElement(BpMangaTitle, { listing });
  };
  const button = () => find("[data-bp-restore-key='manga-title:anime']");
  await shown(page("a:30500", 30500), async () => {
    assert.equal(button()?.textContent, "Watch the anime");
    await click(button());
    const route = bigPictureRoute();
    assert.ok(route.kind === "detail" && route.metaId === "movie:anilist:77");
  });
  await shown(page("s:free-comics::9", 0), async () => assert.ok(!button()));
});
