import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";

const FILE = "music-store/liked-artists.json";
const list = (...names: string[]) =>
  names.map((name) => ({ key: `deezer:${name}`, id: name, connectorId: "deezer", name }));
const artist = (name: string) => ({ id: name, connectorId: "deezer", name });

/** The followed artists as they are at a start of the app, with these files on the disk. */
function start(files: Map<string, string>, readTextFile = async (path: string) => files.get(path)) {
  const loaded = new Map<string, Record<string, (...given: unknown[]) => unknown>>();
  const load = (name: string) => {
    const known = loaded.get(name);
    if (known) return known;
    const code = ts.transpileModule(
      readFileSync(new URL(`../src/lib/music/${name}.ts`, import.meta.url), "utf8"),
      { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } },
    ).outputText;
    const module = { exports: {} as Record<string, (...given: unknown[]) => unknown> };
    const require = (id: string) => {
      if (id === "react") return {};
      if (id === "./local-store" || id === "./own-list") return load(id.slice(2));
      if (id === "./recent-identity") return {};
      if (id === "@/lib/backup-own-lists")
        return { ownListOf: (base: string) => ({ base, owner: "default" }) };
      if (id === "@/lib/own-lists")
        return {
          goesOn: () => true,
          listOwner: () => "default",
          listOwners: () => ["default"],
          onListOwner: () => {},
          ownListKey: (base: string) => base,
          listView: () => "default",
        };
      if (id === "@tauri-apps/plugin-fs")
        return {
          BaseDirectory: { AppData: 1 },
          exists: async (path: string) => path === "music-store" || files.has(path),
          mkdir: async () => {},
          readTextFile,
          writeTextFile: async (path: string, value: string) => void files.set(path, value),
        };
      throw new Error(`Unexpected import ${id}`);
    };
    new Function("require", "module", "exports", "window", "localStorage", code)(
      require,
      module,
      module.exports,
      { __TAURI_INTERNALS__: {} },
      { getItem: () => null, setItem: () => {} },
    );
    loaded.set(name, module.exports);
    return module.exports;
  };
  return {
    ...load("liked-artists"),
    ...load("backup-lists"),
    flush: load("local-store").flushLocalJson,
  };
}

test("a list that could not be opened is not written over by the next artist", async () => {
  const before = JSON.stringify(list("Ana", "Ben"));
  const files = new Map([[FILE, before]]);
  const app = start(files, async () => {
    throw new Error("the file is in use");
  });
  await app.hydrateLikedArtistStore();
  app.toggleLikedArtist(artist("Cleo"));
  await app.flush();
  assert.equal(files.get(FILE), before);

  const next = start(files);
  await next.hydrateLikedArtistStore();
  assert.equal((next.getLikedArtists() as unknown[]).length, 2);
});

/** A start while the list is in use. From the moment `free` is called it can be read again. */
async function startWhileInUse() {
  const files = new Map([[FILE, JSON.stringify(list("Ana", "Ben"))]]);
  let busy = true;
  const app = start(files, async (path) => {
    if (busy) throw new Error("the file is in use");
    return files.get(path);
  });
  await app.hydrateLikedArtistStore();
  return { app, files, free: () => void (busy = false) };
}
const LISTS_KEY = "harbor.music.liked-artists.v1";
const names = (text?: string) =>
  (JSON.parse(text ?? "[]") as { name: string }[]).map((a) => a.name);
type Lists = { data: Record<string, string>; unread: boolean };

test("a backup in between does not open the way to writing over the list", async () => {
  const { app, files, free } = await startWhileInUse();
  free();
  const first = (await app.musicListsForBackup()) as Lists;
  assert.deepEqual([names(first.data[LISTS_KEY]), first.unread], [["Ana", "Ben"], false]);

  app.toggleLikedArtist(artist("Cleo"));
  await app.flush();
  assert.deepEqual(names(files.get(FILE)), ["Ana", "Ben"]);
  // What is on screen now is not all of it, and the next backup says so.
  assert.equal(((await app.musicListsForBackup()) as Lists).unread, true);
});

test("a restore adds to a list that can be read again, and it stays protected", async () => {
  const { app, files, free } = await startWhileInUse();
  free();
  await app.restoreMusicLists({ [LISTS_KEY]: JSON.stringify(list("Dora")) });
  assert.deepEqual(names(files.get(FILE)), ["Ana", "Ben", "Dora"]);
  app.toggleLikedArtist(artist("Cleo"));
  await app.flush();
  assert.deepEqual(names(files.get(FILE)), ["Ana", "Ben", "Dora"]);
});

test("a later good read does not open the way to writing over the list either", async () => {
  const { app, files, free } = await startWhileInUse();
  free();
  await app.musicListsForBackup();
  await app.hydrateLikedArtistStore();
  app.toggleLikedArtist(artist("Cleo"));
  await app.flush();
  assert.deepEqual(names(files.get(FILE)), ["Ana", "Ben"]);
  assert.equal(((await app.musicListsForBackup()) as Lists).unread, true);
});

test("what is left of a damaged list is put beside it, and new artists are kept", async () => {
  const damaged = JSON.stringify(list("Ana", "Ben")).slice(0, -9);
  const files = new Map([[FILE, damaged]]);
  const app = start(files);
  await app.hydrateLikedArtistStore();
  app.toggleLikedArtist(artist("Cleo"));
  await app.flush();
  assert.equal(files.get("music-store/damaged-liked-artists.json"), damaged);
  assert.match(files.get(FILE) ?? "", /Cleo/);
});

test("a list that reads well is added to", async () => {
  const files = new Map([[FILE, JSON.stringify(list("Ana"))]]);
  const app = start(files);
  await app.hydrateLikedArtistStore();
  app.toggleLikedArtist(artist("Cleo"));
  await app.flush();
  assert.match(files.get(FILE) ?? "", /Ana/);
  assert.match(files.get(FILE) ?? "", /Cleo/);
  assert.equal(files.size, 1);
});

test("a list that is damaged again leaves the first rescued one alone (BUG 171)", async () => {
  const files = new Map<string, string>();
  const damage = async (text: string) => {
    files.set(FILE, text);
    const app = start(files);
    await app.hydrateLikedArtistStore();
    return app;
  };
  const rescued = () =>
    [...files.keys()].filter((path) => path.includes("damaged")).map((path) => files.get(path));
  await damage('[{"first');
  await damage('[{"first');
  assert.deepEqual(rescued(), ['[{"first'], "read again at the next start, it is saved once");
  await damage('[{"second');
  assert.deepEqual(rescued(), ['[{"first', '[{"second']);
  for (let i = 0; i < 20; i++) await damage(`[{"${i}`);
  assert.equal(rescued()[0], '[{"first');
  assert.equal(rescued().length, 5, "but the disk doesn't fill with them");
  assert.equal(rescued()[4], '[{"19');
});
