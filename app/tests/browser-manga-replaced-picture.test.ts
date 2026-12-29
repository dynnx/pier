// BUG 402: a picture copied into the browser over an older one stayed the old one until a reload.
import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";

const dom = new JSDOM("", { url: "http://localhost/" });
const { document, localStorage, Event, CustomEvent } = dom.window;
Object.assign(globalThis, { window: dom.window, document, localStorage, Event, CustomEvent });
const disk = new Map<string, File>();
const dir = (path: string): object => ({
  getDirectoryHandle: async (name: string) => dir(`${path}/${name}`),
  entries: async function* () {
    const inside = [...disk.keys()].filter((one) => one.startsWith(`${path}/`));
    const parts = inside.map((one) => one.slice(path.length + 1).split("/"));
    for (const name of new Set(parts.map(([first]) => first)))
      yield [name, { kind: parts.some((p) => p[0] === name && p[1]) ? "directory" : "file" }];
  },
  getFileHandle: async (name: string) => ({
    getFile: async () => disk.get(`${path}/${name}`),
    createWritable: async () => ({
      write: async (file: File) => void disk.set(`${path}/${name}`, file),
      close: async () => {},
    }),
  }),
});
Object.defineProperty(navigator, "storage", { value: { getDirectory: async () => dir("") } });
const shown = new Map<string, Blob>();
URL.createObjectURL = (file) => {
  const url = `blob:${Math.random()}`;
  shown.set(url, file as Blob);
  return url;
};
URL.revokeObjectURL = (url) => void shown.delete(url);

const { browserFileUrl, copyMangaFolderIntoBrowser, OPFS_MANGA_ROOT } =
  await import("../src/lib/web/local-files.ts");
const { addMangaSource, setActiveMangaSource } = await import("../src/lib/manga/sources.ts");
const { chapterPages, popularManga } = await import("../src/lib/manga/api.ts");
const { zipSync, strToU8 } = await import("fflate");

async function copy(words: Record<string, string | Uint8Array<ArrayBuffer>>) {
  const files = Object.entries(words).map(([path, text]) =>
    Object.assign(new File([text], path.split("/").at(-1)!), { webkitRelativePath: path }),
  );
  dom.window.HTMLInputElement.prototype.click = function () {
    Object.defineProperty(this, "files", { value: files });
    this.dispatchEvent(new dom.window.Event("change"));
  };
  await copyMangaFolderIntoBrowser();
}
const seen = async (name: string) =>
  await shown.get(await browserFileUrl(`${OPFS_MANGA_ROOT}/Series/${name}`))?.text();

test("a replaced picture is the new one at once, and the others keep their address", async () => {
  await copy({ "Series/1.png": "old", "Series/2.png": "two" });
  assert.equal(await seen("1.png"), "old");
  assert.equal(await seen("2.png"), "two");
  await copy({ "Series/1.png": "new" });
  assert.equal(await seen("1.png"), "new");
  assert.equal(await seen("2.png"), "two");
  assert.equal(shown.size, 2, "the old picture was kept in memory");
});

const addFolder = () => {
  const source = addMangaSource("Manga files", OPFS_MANGA_ROOT, "local");
  if (source) setActiveMangaSource(source.id);
};
const words = (urls: (string | undefined)[]) =>
  Promise.all(urls.map(async (url) => (await shown.get(url ?? "")?.text()) ?? "broken"));
const pages = async (chapter: string) =>
  words(await chapterPages(`${OPFS_MANGA_ROOT}/Series/${chapter}`));
const book = (text: string) =>
  zipSync({ "1.png": strToU8(text) }, { level: 0 }) as Uint8Array<ArrayBuffer>;

test("a chapter and a cover that were open before the folder is added again are the new ones", async () => {
  disk.clear();
  await copy({ "Top/Series/Ch 1/1.png": "old", "Top/Series/Ch 1/2.png": "two" });
  await copy({ "Top/Series/Ch 2.cbz": book("old book") });
  addFolder();
  assert.deepEqual(await pages("Ch 1"), ["old", "two"]);
  assert.deepEqual(await pages("Ch 2.cbz"), ["old book"]);
  assert.deepEqual(await words((await popularManga()).map((one) => one.cover)), ["old"]);
  await copy({ "Top/Series/Ch 1/1.png": "new", "Top/Series/Ch 2.cbz": book("new book") });
  addFolder();
  assert.deepEqual(await pages("Ch 1"), ["new", "two"]);
  assert.deepEqual(await pages("Ch 2.cbz"), ["new book"]);
  assert.deepEqual(await words((await popularManga()).map((one) => one.cover)), ["new"]);
});
