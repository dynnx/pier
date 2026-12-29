// From the last episode to the manga: the chapter only when it is known, and never back to one read long ago.
import assert from "node:assert/strict";
import test from "node:test";
import { act, click, find, openFirstRun } from "./helpers/first-run-dom.tsx";

const { createElement } = await import("react");
const { ReadMangaAction, ReadOnButton, ReadOnEnd, useReadOn } = await import("../src/views/detail/read-on.tsx");
const { useView } = await import("../src/lib/view.tsx");
const { carriedChapter, dropCarriedChapter } = await import("../src/lib/manga/carried-chapter.ts");
const { recordMangaProgress } = await import("../src/lib/manga-progress.ts");
const { takeMangaReadIntent } = await import("../src/lib/manga/read-intent.ts");
const { useProfiles } = await import("../src/lib/profiles.tsx");

const book = {
  id: 30500,
  type: "MANGA",
  format: "MANGA",
  title: { english: "Harbor Lights" },
  coverImage: null,
  startDate: null,
};
const series = {
  series_id: 555,
  title: "Harbor Lights",
  url: "https://www.mangaupdates.com/series/555",
  type: "Manga",
  anime: { start: "Chap 1 (S1) / Chap 61 (S2)", end: "Chap 60 (S1) / Chap 80 (S2)" },
};
let asked: string[] = [];
/** AniList knows entry n + 1000; entry 9 is told again by another anime, entry 11 goes on. */
const answer = async (input: unknown, init?: RequestInit) => {
  const url = decodeURIComponent(String(input));
  asked.push(url);
  const json = (body: object) => new Response(JSON.stringify(body));
  const kitsu = /source=kitsu&id=(\d+)/.exec(url)?.[1];
  if (kitsu) return json({ anilist: Number(kitsu) + 1000 });
  if (url.includes("mangaupdates"))
    return json(url.includes("search") ? { results: [{ record: series }] } : series);
  if (url.includes("anilist")) {
    const { id } = JSON.parse(String(init?.body)).variables;
    const edges = [{ relationType: "SOURCE", node: book }];
    if (id === 1009)
      edges.push({ relationType: "ALTERNATIVE", node: { ...book, id: 7, type: "ANIME" } });
    if (id === 1011)
      edges.push({ relationType: "SEQUEL", node: { ...book, id: 8, type: "ANIME" } });
    return json({
      data: { Media: { id, title: { english: "Harbor Lights" }, relations: { edges } } },
    });
  }
  throw new TypeError("offline");
};

let view: ReturnType<typeof useView>;
let profile: string | null;
const part = (id: number, name: string) => ({
  meta: { id: `kitsu:${id}`, type: "series", name },
  subtype: "TV",
  episodeCount: 12,
});
const shown = async (
  id: number,
  finished: boolean,
  body: () => Promise<void>,
  { online = true, settings = {}, alone = false, second = false } = {},
) => {
  asked = [];
  dropCarriedChapter();
  const franchise = [
    part(id, "Harbor Lights"),
    ...(alone ? [] : [part(id + 1, "Harbor Lights Season 2")]),
  ] as never;
  const Page = () => {
    globalThis.fetch = (online ? answer : () => Promise.reject(new TypeError("offline"))) as never;
    view = useView();
    profile = useProfiles().activeId;
    const to = useReadOn({
      entryId: `kitsu:${second ? id + 1 : id}`,
      franchise,
      name: "Harbor Lights",
      finished,
    });
    return (
      to && [createElement(ReadOnButton, { key: 1, to }), createElement(ReadOnEnd, { key: 2, to })]
    );
  };
  const { unmount } = await openFirstRun(settings, {}, { setup: Page });
  try {
    for (let i = 0; i < 8; i++) await act(() => new Promise((done) => setTimeout(done, 100)));
    await body();
  } finally {
    await unmount();
  }
};
const button = () => find("[data-read-on] button");
const manga = () => (view as unknown as { mangaId?: string }).mangaId;

test("before the last episode the manga opens without a chapter, and MangaUpdates isn't asked", () =>
  shown(1, false, async () => {
    assert.equal(button()?.textContent, "Read the Manga");
    assert.ok(!find("[data-read-on-end]"));
    assert.equal(asked.filter((url) => url.includes("mangaupdates")).length, 0);
    await click(button());
    assert.equal(manga(), "al::30500");
    assert.equal(carriedChapter("al::30500"), null);
  }));

test("after the last episode it opens the chapter the season stopped at, and says who knows", () =>
  shown(1, true, async () => {
    assert.equal(button()?.textContent, "Read on from chapter 61");
    assert.match(find("[data-read-on-end]")!.textContent!, /From MangaUpdates/);
    assert.ok(asked.every((url) => !url.includes(profile ?? "-")));
    await click(button());
    assert.equal(manga(), "al::30500");
    assert.equal(carriedChapter("al::30500")?.place.chapterNumber, "61");
    assert.equal(carriedChapter("al::30500")?.place.completed, undefined);
  }));

test("whoever has read further isn't sent back", () =>
  shown(1, true, async () => {
    await act(() =>
      recordMangaProgress(profile ?? "", {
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
    assert.equal(button()?.textContent, "Read the Manga");
    await click(button());
    assert.equal(carriedChapter("al::30500"), null);
  }));

test("a story told by two anime names no chapter", () =>
  shown(9, true, async () => assert.equal(button()?.textContent, "Read the Manga")));

test("nor does its next season, which doesn't say so itself", () =>
  shown(9, true, async () => assert.equal(button()?.textContent, "Read the Manga"), {
    second: true,
  }));

test("an end without a season isn't believed when the list of seasons isn't whole", async () => {
  const { anime, title } = series;
  series.anime = { start: "Chap 1", end: "Chap 60" };
  series.title = book.title.english = "Lantern Bay";
  try {
    await shown(11, true, async () => assert.equal(button()?.textContent, "Read the Manga"), {
      alone: true,
    });
  } finally {
    series.anime = anime;
    series.title = book.title.english = title;
  }
});

test("nothing is there without the internet", () =>
  shown(21, true, async () => assert.ok(!button()), { online: false }));

test("nothing is there where manga is hidden", () =>
  shown(1, true, async () => assert.ok(!button()), {
    settings: {
      _navHideMigrateV1: true,
      navCustomization: { order: [], hidden: ["manga"], renamed: {} },
    },
  }));

const action = async (
  props: { entryId: string | null; malId?: number; adult?: boolean },
  body: () => Promise<void>,
  { online = true, settings = {}, kid = false } = {},
) => {
  asked = [];
  let up = online;
  net = () => (up = true);
  const Page = () => {
    globalThis.fetch = ((input: unknown, init?: RequestInit) =>
      up ? answer(input, init) : Promise.reject(new TypeError("offline"))) as never;
    view = useView();
    const profiles = useProfiles();
    profile = profiles.activeId;
    return createElement(ReadMangaAction, { name: "Harbor Lights", ...props });
  };
  const own = { avatar: null, color: "#60a5fa", shareStremioWith: null, passwordHash: null };
  const alex = { ...own, id: "alex", name: "Alex", createdAt: 1, isPrimary: true, kid: null };
  const sam = {
    ...own,
    id: "sam",
    name: "Sam",
    createdAt: 2,
    isPrimary: false,
    kid: { age: 9, curfewMinutes: null, parentPinHash: null },
  };
  const stored = {
    "harbor.profiles.v1": { profiles: [alex, sam], activeId: kid ? "sam" : "alex" },
  };
  const { unmount } = await openFirstRun(settings, stored, { setup: Page });
  const wait = async () => {
    for (let i = 0; i < 8; i++) await act(() => new Promise((done) => setTimeout(done, 100)));
  };
  settle = wait;
  try {
    await wait();
    await body();
  } finally {
    await unmount();
  }
};
let net = () => true;
let settle = async () => {};
const read = () => find("[data-read-manga]");

test("the title's own actions name the manga and open its page", () =>
  action({ entryId: "kitsu:31" }, async () => {
    assert.match(read()!.textContent!, /Read the Manga.*Harbor Lights/);
    await click(read());
    assert.equal(manga(), "al::30500");
  }));

test("a manga begun already is opened where it was left", () =>
  action({ entryId: "kitsu:32" }, async () => {
    const place = {
      id: "al::30500",
      title: "Harbor Lights",
      chapterId: "x::70",
      chapterNumber: "70",
      chapterLabel: "Chapter 70",
      page: 3,
      totalPages: 20,
      updatedAt: 1,
    };
    await act(() => recordMangaProgress(profile ?? "", place));
    await click(read());
    assert.equal(manga(), "al::30500");
    assert.equal(takeMangaReadIntent("al::30500")?.chapterNumber, "70");
  }));

test("no manga is offered to a child, with manga off, or for what isn't an anime", async () => {
  await action({ entryId: "kitsu:33" }, async () => assert.ok(!read()), { kid: true });
  await action({ entryId: "kitsu:33" }, async () => assert.ok(!read()), {
    settings: { navCustomization: { order: [], hidden: ["manga"] } },
  });
  await action({ entryId: "kitsu:33", adult: true }, async () => assert.ok(!read()));
  await action({ entryId: null }, async () => assert.ok(!read()));
});

test("opened without internet, it comes when the internet does", () =>
  action(
    { entryId: "kitsu:34" },
    async () => {
      assert.ok(!read());
      net();
      await act(() => window.dispatchEvent(new window.Event("online")));
      await settle();
      assert.ok(read());
    },
    { online: false },
  ));
