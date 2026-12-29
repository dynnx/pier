import "./_localstorage-stub.ts";
import "./_indexeddb-stub.ts";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { beforeEach, test } from "node:test";

const art = await import("../src/lib/title-art");
const pictures = await import("../src/lib/title-pictures");
const { getTitlePoster, clearTitlePoster } = await import("../src/lib/title-poster");
const { titleArtShelf } = await import("../src/lib/tv-link/title-art-shelf");
import type { SyncItems } from "../src/lib/tv-link/sync";

const A = "https://image.tmdb.org/t/p/w500/a.jpg";
const B = "https://image.tmdb.org/t/p/w500/b.jpg";
const SMALL = `data:image/jpeg;base64,${"A".repeat(400)}`;
const FULL = `data:image/jpeg;base64,${"B".repeat(4000)}`;

function people(active: string | null, ...ids: string[]): void {
  localStorage.setItem(
    "harbor.profiles.v1",
    JSON.stringify({ activeId: active, profiles: ids.map((id, i) => ({ id, isPrimary: !i })) }),
  );
  art.reloadTitleArt();
}

beforeEach(() => {
  localStorage.clear();
  pictures.forgetTitlePicturesForTests();
  people("one", "one", "two");
});

test("a choice belongs to the person who made it", () => {
  assert.equal(art.setTitleArt(["tt1"], "poster", A), true);
  assert.equal(art.titleArt("tt1", "poster"), A);
  assert.equal(art.titleArt("tt1", "backdrop"), undefined);
  people("two", "one", "two");
  assert.equal(art.titleArt("tt1", "poster"), undefined);
  people("one", "one", "two");
  assert.equal(art.titleArt("tt1", "poster"), A);
});

test("every known name of a title shows it, and bringing the original back clears them all", () => {
  art.setTitleArt(["tt1", "tmdb:movie:1"], "poster", A, 50);
  art.setTitleArt(["tt2"], "poster", A, 60);
  assert.equal(art.titleArt("tmdb:movie:1", "poster"), A);
  // Offline the other name can't be looked up, but it was chosen in the same moment.
  art.setTitleArt(["tt1"], "poster", null);
  assert.equal(art.titleArt("tt1", "poster"), undefined);
  assert.equal(art.titleArt("tmdb:movie:1", "poster"), undefined);
  assert.equal(art.titleArt("tt2", "poster"), A);
});

test("the pictures chosen before profiles had their own stay, for everyone here", () => {
  localStorage.clear();
  localStorage.setItem("harbor:title-posters", JSON.stringify({ tt1: A, bad: 3 }));
  localStorage.setItem("harbor:title-logos", JSON.stringify({ tt1: B }));
  people("one", "one", "two");
  assert.equal(getTitlePoster("tt1"), A);
  assert.equal(art.titleArt("tt1", "logo"), B);
  clearTitlePoster("tt1");
  art.reloadTitleArt();
  assert.equal(getTitlePoster("tt1"), undefined);
  people("two", "one", "two");
  assert.equal(getTitlePoster("tt1"), A);
  // Someone who came later never made that choice.
  people("three", "one", "two", "three");
  assert.equal(getTitlePoster("tt1"), undefined);
  // The older app and its backups keep what they had.
  assert.match(localStorage.getItem("harbor:title-posters")!, /tt1/);
});

test("a damaged store is empty, not a crash, and is not written over blindly", () => {
  localStorage.setItem("harbor.title-art.v1.one", '{"tt1":{"poster":["javascript:1",5]},"tt2":7}');
  art.reloadTitleArt();
  assert.equal(art.titleArt("tt1", "poster"), undefined);
  assert.equal(art.titleArt("tt2", "poster"), undefined);
  localStorage.setItem("harbor.title-art.v1.one", "{");
  art.reloadTitleArt();
  assert.equal(art.titleArt("tt1", "poster"), undefined);
});

test("a name such as __proto__ or constructor holds nothing", () => {
  assert.equal(art.titleArt("constructor", "poster"), undefined);
  assert.equal(art.titleArt("__proto__", "poster"), undefined);
  art.setTitleArt(["__proto__"], "poster", A);
  assert.equal(({} as Record<string, unknown>).poster, undefined);
});

test("thousands of titles stay quick and complete", () => {
  const many = Object.fromEntries(
    Array.from({ length: 5000 }, (_, i) => [`tt${i}`, { poster: [A, i + 1] }]),
  );
  localStorage.setItem("harbor.title-art.v1.one", JSON.stringify(many));
  art.reloadTitleArt();
  const started = performance.now();
  for (let i = 0; i < 5000; i++) assert.equal(art.titleArt(`tt${i}`, "poster"), A);
  assert.ok(performance.now() - started < 400);
});

/** Two devices of one person: each keeps its own store, both read one file. */
function devices() {
  const file: { covers: SyncItems; pictures: SyncItems } = { covers: {}, pictures: {} };
  const saved = new Map<string, { store: Map<string, string>; pics: unknown }>();
  const run = async <T>(name: string, work: () => T | Promise<T>): Promise<T> => {
    localStorage.clear();
    const held = saved.get(name);
    for (const [key, value] of held?.store ?? []) localStorage.setItem(key, value);
    pictures.forgetTitlePicturesForTests(held?.pics as never);
    people("one", "one");
    const out = await work();
    const store = new Map<string, string>();
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i)!;
      store.set(key, localStorage.getItem(key)!);
    }
    saved.set(name, { store, pics: pictures.heldTitlePictures() });
    return out;
  };
  const sync = (name: string, now: number) =>
    run(name, () => {
      const news = titleArtShelf.round(file, now);
      if (!news) return 0;
      Object.assign(file.covers, news.covers);
      Object.assign(file.pictures, news.pictures);
      return Object.keys(news.covers).length + Object.keys(news.pictures).length;
    });
  return { file, run, sync };
}

test("two devices: the later choice wins per kind of picture, and it settles", async () => {
  const { run, sync, file } = devices();
  await run("mac", () => art.setTitleArt(["tt1"], "poster", A, 100));
  await run("pc", () => {
    art.setTitleArt(["tt1"], "poster", B, 200);
    art.setTitleArt(["tt1"], "backdrop", A, 90);
  });
  await sync("mac", 300);
  await sync("pc", 301);
  await sync("mac", 302);
  await run("mac", () => {
    assert.equal(art.titleArt("tt1", "poster"), B);
    assert.equal(art.titleArt("tt1", "backdrop"), A);
    art.setTitleArt(["tt1"], "poster", null, 50);
  });
  // The clock of the Mac is behind, and what was done last still counts.
  await sync("mac", 303);
  await sync("pc", 304);
  await run("pc", () => assert.equal(art.titleArt("tt1", "poster"), undefined));
  assert.equal(await sync("mac", 305), 0);
  assert.equal(await sync("pc", 306), 0);
  assert.equal(Object.keys(file.covers).length, 1);
});

test("the same moment on both: they end up with the same one", async () => {
  const { run, sync } = devices();
  await run("mac", () => art.setTitleArt(["tt1"], "poster", A, 1));
  await run("pc", () => art.setTitleArt(["tt1"], "poster", B, 1));
  for (let i = 0; i < 3; i++) {
    await sync("mac", 10 + i);
    await sync("pc", 20 + i);
  }
  const mac = await run("mac", () => art.titleArt("tt1", "poster"));
  const pc = await run("pc", () => art.titleArt("tt1", "poster"));
  assert.equal(mac, pc);
  assert.equal((await sync("mac", 99)) + (await sync("pc", 99)), 0);
});

test("an address with a key in it, or of a server at home, never leaves the device", async () => {
  const { run, sync, file } = devices();
  await run("mac", () => {
    art.setTitleArt(["tt1"], "poster", "http://192.168.1.9:8096/Items/1/Images?api_key=s", 5);
    art.setTitleArt(["tt2"], "poster", "https://posters.example/key-123/tt2.jpg", 5);
    art.setTitleArt(["a b"], "poster", A, 5);
    art.setTitleArt(["tt3"], "poster", `${A}?api_key=s`, 5);
  });
  await sync("mac", 10);
  const text = JSON.stringify(file);
  assert.doesNotMatch(text, /api_key|192\.168|key-123|a b/);
  assert.match(text, /tt3/);
  assert.equal(await sync("mac", 11), 0);
});

test("an own picture goes along small, and is dropped once nothing uses it", async () => {
  const { run, sync, file } = devices();
  const id = await run("mac", async () => {
    const own = await pictures.keepTitlePicture({ small: SMALL, full: FULL });
    art.setTitleArt(["tt1", "tmdb:movie:1"], "poster", pictures.pictureRef(own), 10);
    assert.match(art.titleArt("tt1", "poster")!, /^(blob:|data:)/);
    return own;
  });
  await sync("mac", 20);
  assert.equal(file.pictures[`pic|${id}`].v, SMALL);
  assert.doesNotMatch(JSON.stringify(file), /BBBB/);
  await sync("pc", 21);
  await run("pc", () => {
    assert.match(art.titleArt("tt1", "poster")!, /^(blob:|data:)/);
    art.setTitleArt(["tt1", "tmdb:movie:1"], "poster", null, 30);
  });
  await sync("pc", 40);
  assert.equal(file.pictures[`pic|${id}`].v, null);
  await sync("mac", 41);
  await run("mac", () => assert.equal(art.titleArt("tt1", "poster"), undefined));
  assert.equal(await sync("mac", 42), 0);
});

test("a picture that did not come along leaves the original", async () => {
  const { run, sync, file } = devices();
  file.covers["art|tt1"] = { at: 5, v: { poster: ["pic:0123456789abcdef", 5] } } as never;
  await sync("pc", 10);
  await run("pc", () => assert.equal(art.titleArt("tt1", "poster"), undefined));
});

test("the pictures together stay within the limit of the file", async () => {
  const { run, sync, file } = devices();
  await run("mac", async () => {
    for (let i = 0; i < 40; i++) {
      const small = `data:image/jpeg;base64,${String.fromCharCode(65 + (i % 26)).repeat(39_000 + i * 4)}`;
      const id = await pictures.keepTitlePicture({ small, full: small });
      art.setTitleArt([`tt${i}`], "poster", pictures.pictureRef(id), i + 1);
    }
  });
  await sync("mac", 100);
  assert.ok(JSON.stringify(file.pictures).length < 720_000);
  assert.ok(Object.keys(file.pictures).length >= 15);
  assert.equal(await sync("mac", 101), 0);
});

test("what a newer app wrote in a line stays in it, and nonsense is not taken", async () => {
  const { run, sync, file } = devices();
  file.covers["art|tt1"] = {
    at: 5,
    v: { poster: [A, 5], square: ["later", 5], logo: ["http://home/x", 5], backdrop: [B, -1] },
  } as never;
  file.covers["art|tt9"] = { at: 5, v: "?" } as never;
  await sync("pc", 10);
  await run("pc", () => {
    assert.equal(art.titleArt("tt1", "poster"), A);
    assert.equal(art.titleArt("tt1", "logo"), undefined);
    assert.equal(art.titleArt("tt1", "backdrop"), undefined);
    art.setTitleArt(["tt1"], "poster", B, 20);
  });
  await sync("pc", 30);
  const v = file.covers["art|tt1"].v as Record<string, unknown>;
  assert.deepEqual(v.square, ["later", 5]);
  assert.deepEqual(v.poster, [B, 20]);
});

test("while the own pictures can't be read none is taken for gone", async () => {
  const { run, sync, file } = devices();
  await run("mac", async () => {
    const id = await pictures.keepTitlePicture({ small: SMALL, full: FULL });
    art.setTitleArt(["tt1"], "poster", pictures.pictureRef(id), 10);
  });
  await sync("mac", 20);
  await run("mac", () => {
    pictures.forgetTitlePicturesForTests(null);
    const news = titleArtShelf.round(file, 30);
    assert.deepEqual(news, { covers: {}, pictures: {} });
  });
});

test("a backup brings chosen and own pictures back, and the later choice stays", async () => {
  const { joinWithOwn } = await import("../src/lib/backup-join");
  const joinBackup = (key: string, file: unknown, own: unknown) => {
    const data = { [key]: JSON.stringify(file) };
    joinWithOwn(data, () => JSON.stringify(own));
    return JSON.parse(data[key]);
  };
  const key = "harbor.title-art.v1.one";
  const file = { tt1: { poster: [A, 5], logo: [A, 9] }, tt2: { poster: [B, 1] } };
  const own = { tt1: { poster: [null, 8], logo: [B, 2] } };
  assert.deepEqual(joinBackup(key, file, own), {
    tt1: { poster: [null, 8], logo: [A, 9] },
    tt2: { poster: [B, 1] },
  });
  const extras = await import("../src/lib/backup-extras");
  const id = await pictures.keepTitlePicture({ small: SMALL, full: FULL });
  const saved = await extras.buildExtras({
    artwork: true,
    avatars: false,
    reading: false,
    watching: false,
    signIns: false,
  });
  assert.deepEqual(saved?.titlePictures?.[id], { small: SMALL, full: FULL });
  const read = extras.readExtras(
    JSON.parse(JSON.stringify({ titlePictures: { ...saved!.titlePictures, "../x": 1, ab: {} } })),
  );
  assert.deepEqual(Object.keys(read!.titlePictures!), Object.keys(saved!.titlePictures!));
  await pictures.dropTitlePictures(new Set());
  assert.equal(pictures.titlePictureUrl(id), undefined);
  assert.equal((await extras.restoreExtras(read!)).size, 0);
  assert.ok(pictures.titlePictureUrl(id));
});

test("a deleted profile takes its choices along, and a backup files them with the pictures", async () => {
  const { sectionOf } = await import("../src/lib/backup");
  assert.equal(sectionOf("harbor.title-art.v1.one"), "theme");
  const { readFileSync } = await import("node:fs");
  const source = readFileSync(new URL("../src/lib/profiles.tsx", import.meta.url), "utf8");
  assert.match(source, /"harbor\.title-art\.v1\."/);
});

const shared = JSON.parse(
  readFileSync(new URL("../../tools/parity/examples/covers.json", import.meta.url), "utf8"),
) as {
  addresses: Array<[string | null, boolean]>;
  rounds: Array<{
    name: string;
    file: SyncItems;
    local: Record<string, import("../src/lib/title-art").ArtRecord>;
    news: SyncItems;
    localAfter: Record<string, unknown>;
  }>;
};

test("the shared examples: which picture may travel", () => {
  for (const [value, expected] of shared.addresses) {
    localStorage.setItem(
      "harbor.title-art.v1.one",
      JSON.stringify({ tt1: { poster: [value, 5] } }),
    );
    art.reloadTitleArt();
    const news = titleArtShelf.round({ covers: {}, pictures: {} }, 1000);
    assert.equal(!!news?.covers["art|tt1"], expected, String(value));
  }
});

for (const { name, file, local, news, localAfter } of shared.rounds)
  test(`the shared examples: ${name}`, () => {
    localStorage.setItem("harbor.title-art.v1.one", JSON.stringify(local));
    art.reloadTitleArt();
    assert.deepEqual(titleArtShelf.round({ covers: file, pictures: {} }, 1000)?.covers, news);
    assert.deepEqual(Object.fromEntries(art.titleArtBook().book), localAfter);
  });
