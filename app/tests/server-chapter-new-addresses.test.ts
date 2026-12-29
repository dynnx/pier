// BUG 398: the addresses of a chapter's pages run out while it waits on Pier Server.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";

type Item = Record<string, any>;
const OUT = "The address does not work any more (403). Start it again from the title's page.";
const item = (next: Item = {}): Item => ({
  id: "one",
  kind: "manga",
  mangaId: "m",
  metaId: "m",
  chapterId: "c",
  title: "Manga",
  poster: "p",
  chapter: "4",
  status: "paused",
  error: null,
  done: 2,
  total: 3,
  ...next,
});

function page(first: Item[], addresses = ["1", "2", "3"]) {
  let items = first;
  let listener = () => {};
  const asked: boolean[] = [];
  const calls: unknown[] = [];
  const mocks: Record<string, unknown> = {
    "@/lib/manga/api": {
      chapterPages: async (_: string, fresh: boolean) => {
        asked.push(fresh);
        return addresses.map((n) => `https://new.example/${n}`);
      },
    },
    "@/lib/manga/sources/suwayomi/auth-registry": { isSuwayomiServerUrl: () => false },
    "@/lib/server/saved": {
      savesOnServer: () => true,
      savedItems: () => items,
      savedPoster: () => null,
      savedPageUrl: () => "",
      subscribeSaved: (run: () => void) => void (listener = run),
      sendSaved: async () => {},
      changeSaved: async (what: string, ids: string[]) => void calls.push([what, ...ids]),
      addSaved: async (request: Item) => {
        calls.push(["add", request.chapterId, request.pages.map((one: Item) => one.url).join()]);
        return items[0];
      },
    },
    "./plugins/adapter": { pageHeadersFor: () => ({}) },
    "./plugins/page-work": { hasPageWork: () => false },
  };
  const code = ts.transpileModule(readFileSync("src/lib/manga/server-chapters.ts", "utf8"), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;
  const exports: Record<string, any> = {};
  new Function("require", "exports", code)((name: string) => mocks[name], exports);
  const rest = () => new Promise((done) => setTimeout(done, 5));
  return {
    asked,
    calls,
    ...(exports as { changeServerChapters: any; saveChapterOnServer: any }),
    async now(next: Item) {
      items = [item(next)];
      listener();
      await rest();
    },
  };
}
const NEW = "https://new.example/1,https://new.example/2,https://new.example/3";

test("resuming a chapter whose addresses ran out asks for new ones, once", async () => {
  const p = page([item()]);
  await p.now({});
  p.changeServerChapters("resume", ["c"]);
  await p.now({ status: "downloading" });
  await p.now({ status: "error", error: OUT });
  assert.deepEqual(p.calls, [
    ["resume", "one"],
    ["add", "c", NEW],
  ]);
  assert.deepEqual(p.asked, [true], "the kept addresses were used again");
  await p.now({ status: "downloading" });
  await p.now({ status: "error", error: OUT });
  assert.equal(p.calls.length, 2, "it went on asking");
});

test("other faults, and one from before this page was opened, wait for the person", async () => {
  const p = page([item()]);
  await p.now({ status: "error", error: OUT });
  await p.now({ status: "downloading" });
  await p.now({ status: "error", error: "The disk of the server is full." });
  assert.deepEqual(p.calls, []);
});

test("Retry keeps the pages that are there, unless their number changed", async () => {
  const same = page([item({ status: "error" })]);
  await same.saveChapterOnServer("m", "c", {});
  assert.deepEqual(same.calls, [["add", "c", NEW]]);
  const other = page([item({ status: "error" })], ["1", "2"]);
  await other.saveChapterOnServer("m", "c", {});
  assert.deepEqual(other.calls[0], ["remove", "one"]);
});
