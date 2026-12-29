import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";
import "./_localstorage-stub.ts";
import "./_indexeddb-stub.ts";

// Followed and blocked artists and the recent collections are files of the desktop app. Each step
// here is one start of the app on a pretend device, with a made-up disk.
type Disk = Record<string, string>;
type Step = {
  files: Disk;
  local?: Disk;
  locked?: boolean;
  /** Nothing can be put beside a damaged file. */
  full?: boolean;
  phone?: boolean;
  parts?: string[];
  restore?: string;
};
type Done = { files: Disk; local: Disk; file: string };

async function run({ files, local, locked, full, phone, parts, restore }: Step): Promise<Done> {
  const disk = new Map(Object.entries(files));
  for (const [key, value] of Object.entries(local ?? {})) localStorage.setItem(key, value);
  type Given = { path?: string };
  Object.assign(globalThis, {
    __TAURI_INTERNALS__: {
      invoke: async (name: string, given: Given | Uint8Array, more?: { headers: Disk }) => {
        const path = (given as Given)?.path ?? "";
        if (name === "plugin:fs|exists")
          return disk.has(path) || [...disk.keys()].some((one) => one.startsWith(`${path}/`));
        if (name === "plugin:fs|read_text_file") {
          if (locked) throw new Error("the file is in use");
          return [...new TextEncoder().encode(disk.get(path))];
        }
        if (name === "plugin:fs|write_text_file") {
          const to = decodeURIComponent(more!.headers.path);
          if (full && to.includes("damaged-")) throw new Error("no room");
          disk.set(to, new TextDecoder().decode(given as Uint8Array));
        }
        return null;
      },
    },
  });
  const { applyBackup, buildBackup, buildPhoneBackup, parseBackup } =
    await import("../src/lib/backup.ts");
  if (restore) {
    const read = parseBackup(restore);
    assert.ok(read.ok);
    await applyBackup(read.backup);
  }
  const file = phone ? await buildPhoneBackup() : await buildBackup(parts as never);
  const keys = Array.from({ length: localStorage.length }, (_, at) => localStorage.key(at)!);
  return {
    files: Object.fromEntries(disk),
    local: Object.fromEntries(keys.map((key) => [key, localStorage.getItem(key)!])),
    file: JSON.stringify(file),
  };
}

const MARK = "\nDONE ";
if (process.env.MUSIC_STEP) {
  const done = await run(JSON.parse(process.env.MUSIC_STEP));
  process.stdout.write(MARK + JSON.stringify(done), () => process.exit(0));
}

function start(step: Step): Done {
  const { NODE_TEST_CONTEXT: _, ...env } = process.env;
  const args = process.execArgv.filter((arg) => !arg.startsWith("--test"));
  const out = execFileSync(process.execPath, [...args, fileURLToPath(import.meta.url)], {
    env: { ...env, MUSIC_STEP: JSON.stringify(step) },
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  });
  return JSON.parse(out.slice(out.lastIndexOf(MARK) + MARK.length));
}

const names = (text: string) => (JSON.parse(text) as { name: string }[]).map(({ name }) => name);
const at = (store: string) => `music-store/${store}.json`;
const follow = (id: string, more = {}) => ({
  key: `deezer:${id}`,
  id,
  connectorId: "deezer",
  name: id,
  ...more,
});
const block = (id: string, play: boolean, show: boolean) => ({
  key: `deezer:${id}`,
  name: id,
  match: id.toLowerCase(),
  play,
  show,
});
const album = (id: string, when: number) => ({
  kind: "album",
  id,
  name: id,
  artist: "Ana",
  artwork: "https://pictures.example/a.jpg",
  at: when,
});
const mix = (id: string, when: number) => ({
  kind: "playlist",
  id,
  name: id,
  artwork: [],
  at: when,
});
const link = (key: string, id: string) => ({ key, kind: "playlist", id });
const disk = (lists: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(lists).map(([name, list]) => [at(name), JSON.stringify(list)]));
const HIDDEN = "harbor.music.recents.hidden.v1";
const FULL = {
  files: disk({
    "liked-artists": [follow("Ana"), follow("Ben")],
    "artist-blocks": [block("Cleo", true, false)],
    "recent-destinations": [album("First", 20), album("Second", 10)],
    "recent-contexts": { contexts: [mix("Road", 5)], links: [link("song", "Road")] },
  }),
  local: { "harbor.profile.lastSelectAt": "1", [HIDDEN]: '["t1"]' },
};

if (!process.env.MUSIC_STEP) {
  test("the Music lists come back on a new device", () => {
    const { file } = start(FULL);
    assert.equal(JSON.parse(file).unread, undefined);
    const next = start({ files: {}, restore: file });
    assert.deepEqual(next.files, FULL.files);
    assert.equal(next.local[HIDDEN], '["t1"]');
    // And from there once more: they are really read from the disk again.
    assert.deepEqual(start({ files: next.files }).files, FULL.files);
  });

  test("a restore only adds to the lists that are here", () => {
    const { file } = start(FULL);
    const here = disk({
      "liked-artists": [follow("Dora"), follow("Ana", { artwork: "https://pictures.example/b" })],
      "artist-blocks": [block("Cleo", false, true), block("Eli", true, true)],
      "recent-destinations": Array.from({ length: 11 }, (_, n) => album(`Own ${n}`, n)),
      "recent-contexts": {
        contexts: [mix("Own mix", 1)],
        links: [link("song", "Own mix")],
      },
    });
    const { files, local } = start({ files: here, local: { [HIDDEN]: '["t2"]' }, restore: file });
    assert.deepEqual(names(files[at("liked-artists")]), ["Dora", "Ana", "Ben"]);
    assert.equal(JSON.parse(files[at("liked-artists")])[1].artwork, "https://pictures.example/b");
    assert.deepEqual(JSON.parse(files[at("artist-blocks")]), [
      block("Cleo", false, true),
      block("Eli", true, true),
    ]);
    // Twelve is all the app keeps, and none of those here make room.
    const recent = names(files[at("recent-destinations")]);
    assert.equal(recent.length, 12);
    assert.equal(recent.filter((name) => name.startsWith("Own")).length, 11);
    assert.ok(recent.includes("First"));
    assert.deepEqual(JSON.parse(files[at("recent-contexts")]), {
      contexts: [mix("Own mix", 1), mix("Road", 5)],
      links: [link("song", "Own mix")],
    });
    assert.deepEqual(JSON.parse(local[HIDDEN]).sort(), ["t1", "t2"]);
  });

  test("a list that can't be read is told, and a restore leaves it alone", () => {
    const locked = start({ ...FULL, locked: true });
    assert.deepEqual(JSON.parse(locked.file).unread, ["music"]);
    const { file } = start({ ...FULL, files: disk({ "liked-artists": [follow("New")] }) });
    assert.deepEqual(start({ ...FULL, locked: true, restore: file }).files, FULL.files);
    const half = { ...FULL.files, [at("liked-artists")]: '[{"key":"deezer:Ana","na' };
    assert.deepEqual(JSON.parse(start({ ...FULL, files: half }).file).unread, ["music"]);
    // Nothing there is not the same as unreadable.
    assert.equal(JSON.parse(start({ files: {} }).file).unread, undefined);
  });

  test("a restore puts a good list in the place of a damaged or empty file", () => {
    const { file } = start(FULL);
    const list = at("liked-artists");
    const aside = at("damaged-liked-artists");
    for (const text of ['[{"key":"deezer:Dora","na', "", "\0\0\0\0"]) {
      const files = { ...FULL.files, [list]: text };
      const done = start({ files, restore: file });
      assert.deepEqual(names(done.files[list]), ["Ana", "Ben"], JSON.stringify(text));
      assert.equal(done.files[aside], text || undefined, "what was in it is beside it");
      assert.equal(JSON.parse(done.file).unread, undefined, "the next backup has all of it");
      assert.deepEqual(start({ files: done.files }).files, done.files);
      // When it can't be put beside it, it is not written over.
      if (text) assert.deepEqual(start({ files, restore: file, full: true }).files, files);
    }
  });

  test("a second damaged file does not take the place of the first", () => {
    const list = at("liked-artists");
    const aside = [at("damaged-liked-artists"), at("damaged-2-liked-artists")];
    const { file } = start(FULL);
    const once = start({ files: { [list]: "[first" }, restore: file }).files;
    const twice = start({ files: { ...once, [list]: "[second" }, restore: file }).files;
    assert.deepEqual([twice[aside[0]], twice[aside[1]]], ["[first", "[second"]);
    const again = start({ files: { ...twice, [list]: "[first" } }).files;
    assert.equal(Object.keys(again).filter((path) => path.includes("damaged-")).length, 2);
  });

  test("they belong to one part of the backup", () => {
    const only = (parts: string[]) => Object.keys(JSON.parse(start({ ...FULL, parts }).file).data);
    assert.ok(only(["other"]).includes("harbor.music.liked-artists.v1"));
    assert.ok(!only(["theme", "settings"]).some((key) => key.startsWith("harbor.music.")));
  });

  test("no address with a sign-in of a music server goes along", () => {
    const word = "MADEUPSIGNIN";
    const files = disk({
      "liked-artists": [
        follow("Ana", { artwork: `https://m.example/rest/getCoverArt?u=me&t=${word}&s=1` }),
        follow("Ben", { artwork: `https://me:${word}@m.example/b.jpg` }),
      ],
      "recent-contexts": {
        contexts: [
          {
            ...mix("Road", 5),
            kind: "similar",
            artwork: [`https://m.example/a?X-Plex-Token=${word}`, "https://m.example/a?tag=1"],
            seed: { id: "s", title: "S", playbackUrl: `https://m.example/${word}` },
          },
        ],
        links: [],
      },
    });
    for (const phone of [false, true]) {
      const { file } = start({ ...FULL, files, phone });
      assert.ok(!file.includes(word));
      assert.deepEqual(names(JSON.parse(file).data["harbor.music.liked-artists.v1"]), [
        "Ana",
        "Ben",
      ]);
    }
    const { data } = JSON.parse(start({ ...FULL, files }).file);
    assert.deepEqual(JSON.parse(data["harbor.music.recent-contexts.v1"]).contexts[0].artwork, [
      "https://m.example/a?tag=1",
    ]);
  });

  test("nor one that is written in another way or inside another address", () => {
    const word = "MADEUPSIGNIN";
    const twice = (text: string) => encodeURIComponent(encodeURIComponent(text));
    const bad = [
      `https://m.example/a.jpg?pw=${word}`,
      `https://m.example/a.jpg?jwt=${word}`,
      `//me:${word}@m.example/a.jpg`,
      `me:${word}@m.example/a.jpg`,
      `https://p.example/?url=${encodeURIComponent(`https://m.example/a?t=${word}`)}`,
      `https://p.example/?url=${twice(`https://me:${word}@m.example/a`)}`,
      `https://p.example/${encodeURIComponent(`https://m.example/a?pw=${word}`)}/200`,
    ];
    const good = [
      "https://m.example/a.jpg?w=200&h=200",
      "https://i.ytimg.com/vi/x/hq720.jpg?sqp=abc&rs=def",
      `https://p.example/?url=${encodeURIComponent("https://m.example/a.jpg?w=1")}`,
      "//m.example/50%25.jpg",
      "data:image/png;base64,AAAA",
    ];
    const files = disk({
      "liked-artists": bad.map((artwork, n) => follow(`Bad ${n}`, { artwork })),
      "recent-contexts": {
        contexts: [{ ...mix("Road", 5), artwork: [...bad, ...good] }],
        links: [],
      },
    });
    const { data } = JSON.parse(start({ ...FULL, files }).file);
    assert.ok(!JSON.stringify(data).includes(word));
    assert.equal(JSON.parse(data["harbor.music.liked-artists.v1"]).length, bad.length);
    assert.deepEqual(JSON.parse(data["harbor.music.recent-contexts.v1"]).contexts[0].artwork, good);
  });
}
