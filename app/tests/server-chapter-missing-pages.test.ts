import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";

// A chapter whose pictures come from this page: when sending stops half way, it can be tried again.
const g = globalThis as any;
const sent: number[] = [];
const removed: string[] = [];
let broken = 2;
let item: any = null;
let lacksNow: number[] | null = null;
g.__chapterServer = {
  item: () => item,
  async addSaved() {
    if (!item)
      item = {
        id: "one",
        kind: "manga",
        metaId: "m",
        title: "Manga",
        mangaId: "m",
        chapterId: "c1",
        chapter: "1",
        status: "downloading",
        done: 0,
        total: 3,
        missing: [0, 1, 2],
        hasPoster: false,
        poster: null,
      };
    else if (item.status === "error")
      item = { ...item, status: "downloading", missing: lacksNow ?? item.missing };
    lacksNow = null;
    return item;
  },
  async changeSaved(what: string, ids: string[]) {
    if (what === "remove") {
      removed.push(...ids);
      item = null;
    }
  },
  async sendSaved(_: string, part: string) {
    const page = Number(part.split("/")[1]);
    if (page === broken) throw new Error("the line dropped");
    sent.push(page);
    const missing = item.missing.filter((n: number) => n !== page);
    item = {
      ...item,
      missing,
      done: 3 - missing.length,
      status: missing.length ? "downloading" : "done",
    };
  },
};
const stubs: Record<string, string> = {
  "@/lib/manga/api": `export const chapterPages = async () => [0, 1, 2].map((n) => "https://fixture.invalid/" + n);`,
  "@/lib/manga/sources/suwayomi/auth-registry": `export const isSuwayomiServerUrl = () => false;`,
  "@/lib/server/saved": `const s = globalThis.__chapterServer;
    export const { addSaved, changeSaved, sendSaved } = s;
    export const savedItems = () => (s.item() ? [s.item()] : []);
    export const savedPageUrl = () => "/x", savedPoster = () => null, savesOnServer = () => true, subscribeSaved = () => () => {};`,
  "./plugins/adapter": `export const pageHeadersFor = () => ({});`,
  "./plugins/page-work": `export const hasPageWork = () => true;`,
  "@/views/manga/manga-reader/chapter-image-cache": `export const chapterImageBlob = async () => new Blob(["x"]);`,
};
registerHooks({
  resolve: (name, context, next) =>
    name in stubs && !context.parentURL?.includes("/tests/")
      ? { url: `data:text/javascript,${encodeURIComponent(stubs[name])}`, shortCircuit: true }
      : next(name, context),
});
const {
  saveChapterOnServer,
  saveChaptersOnServer,
  serverBatch,
  serverChapter,
  serverChapterGroups,
} = await import("../src/lib/manga/server-chapters.ts");
console.error = () => {};

test("a chapter that stopped half way says so and sends only what is missing", async () => {
  assert.equal(await saveChapterOnServer("m", "c1", { title: "Manga", chapter: "1" }), false);
  const stopped = serverChapter("c1");
  assert.deepEqual([stopped.status, stopped.done, stopped.total], ["error", 2, 3]);
  assert.equal(serverChapter("c1"), stopped, "the same answer until something changes");
  assert.equal(serverChapterGroups("active")[0].chapters[0].rec?.status, "error");
  broken = -1;
  await saveChaptersOnServer("m", [{ chapterId: "c1" }]);
  assert.deepEqual(sent, [0, 1, 2]);
  assert.equal(serverChapter("c1").status, "done");
  assert.equal(serverBatch("m").status, "done");
});

test("one the server gave up on keeps the pages it has", async () => {
  item = { ...item, status: "error", missing: [1], done: 2 };
  sent.length = 0;
  assert.equal(await saveChapterOnServer("m", "c1"), true);
  assert.deepEqual([sent, removed], [[1], []]);
});

test("one whose waiting pages had an address keeps what is there too", async () => {
  // A page with an address isn't on the list; the server puts it there once this page sends it.
  item = { ...item, status: "error", missing: [], done: 1 };
  lacksNow = [1, 2];
  sent.length = 0;
  await saveChapterOnServer("m", "c1");
  assert.deepEqual([sent, removed], [[1, 2], []]);
});

test("one with another number of pages than the source has now starts again", async () => {
  item = { ...item, status: "error", missing: [3], done: 3, total: 4 };
  sent.length = 0;
  await saveChapterOnServer("m", "c1");
  assert.deepEqual([sent, removed], [[0, 1, 2], ["one"]]);
});
