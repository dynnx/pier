import "./_localstorage-stub.ts";
import assert from "node:assert/strict";
import {
  execFileSync,
  spawn,
  spawnSync,
  type ChildProcessWithoutNullStreams,
} from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { after, before, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { createListStore, type CustomList } from "../src/lib/custom-lists";
import { isCut, joinedList, joinLists, knownList } from "../src/lib/tv-link/list-log";
import * as sync from "../src/lib/tv-link/sync";
import { syncLines, type SyncStores } from "../src/lib/tv-link/sync-lines";
import * as oldSync from "./fixtures/sync-1.6.0/sync";
import {
  syncLines as oldLines,
  type SyncStores as OldStores,
} from "./fixtures/sync-1.6.0/sync-lines";

// BUG 563: own lists of 300 to 1,500 titles between this app, Pier 1.6.0 as it was given out, and
// the iPhone's real LinkSync.swift. PIER_APPLE is another copy of the apple folder to use.

type Items = sync.SyncItems;
type Device = {
  name: string;
  titles: () => Promise<string[]>;
  set: (ids: string[], now: number) => Promise<void>;
  cloud: (file: Items, now: number) => Promise<Items>;
};

let macs = 0;

/** A Mac with this version's code and its real store for lists, or with 1.6.0's syncing. */
class Mac implements Device {
  key = `test.lists.${++macs}`;
  store = createListStore(this.key);
  book = sync.emptyBook();
  lines: sync.SyncLine[];
  code: Pick<typeof sync, "look" | "merge" | "pick" | "syncAnswer">;
  closes = false;
  film = "The Name of a Film";
  picture = (id: string): string => `https://images.metahub.space/poster/medium/${id}/img`;
  constructor(
    public name: string,
    public old = false,
  ) {
    const stores = {
      lists: () => this.lists,
      putList: this.store.putList,
    };
    const all = old
      ? oldLines(stores as unknown as OldStores)
      : syncLines(stores as unknown as SyncStores);
    this.lines = (all as sync.SyncLine[]).filter((line) => line.key === "list|");
    // Read again each time, since `stops` opens the store again.
    stores.putList = (...given) => this.store.putList(...given);
    this.code = (old ? oldSync : sync) as typeof sync;
  }
  /** A 1.6.0 gets this version, with everything it had. */
  update() {
    this.old = false;
    const stores = { lists: () => this.lists, putList: this.store.putList };
    this.lines = syncLines(stores as unknown as SyncStores).filter((line) => line.key === "list|");
    this.code = sync;
    this.restart();
  }
  get lists(): CustomList[] {
    return this.store.readLists();
  }
  titles = async () => (this.lists[0]?.items ?? []).map(({ id }) => id);
  set = async (ids: string[], now: number) => {
    const held = new Map(this.lists[0]?.items.map((item) => [item.id, item]));
    const items = ids.map(
      (id) =>
        held.get(id) ?? {
          id,
          type: "movie" as const,
          name: this.film,
          poster: this.picture(id),
          addedAt: 1,
        },
    );
    const { id = "big", name = "Big" } = this.lists[0] ?? {};
    this.store.putList(id, { name, items });
    this.code.look(this.book, this.lines, now);
    this.restart();
  };
  /** As after the app was closed and opened: everything goes through what is really saved. */
  restart() {
    const text = JSON.stringify(this.book);
    this.book = (
      this.old ? oldSync.readBook(text, 2_000_000_000_000) : sync.readBook(text)
    ) as sync.SyncBook;
  }
  answer = (body: Record<string, unknown>, peer: string, now: number): unknown => {
    const host = { book: this.book, lines: this.lines, save: () => {}, stremio: false, peer };
    const given = this.code.syncAnswer(host, body, now);
    assert.equal(given.status, 200);
    this.restart();
    return given.body;
  };
  /** The app closes after the book was saved, before the lists get what came in, or right after. */
  stops(file: Items, now: number, written = false) {
    sync.look(this.book, this.lines, now);
    const lists = localStorage.getItem(this.key);
    let disk = JSON.stringify(this.book);
    sync.merge(
      this.book,
      this.lines,
      sync.readItems(structuredClone(file)),
      now,
      (book) => void (disk = JSON.stringify(book)),
      now,
      "cloud",
    );
    if (!written && lists === null) localStorage.removeItem(this.key);
    else if (!written) localStorage.setItem(this.key, lists!);
    this.store = createListStore(this.key);
    this.book = sync.readBook(disk);
  }
  cloud = async (file: Items, now: number): Promise<Items> => {
    if (this.closes) this.stops(file, now);
    const { look, merge, pick } = this.code;
    look(this.book, this.lines, now);
    const theirs = sync.readItems(structuredClone(file));
    for (const [key, item] of Object.entries(theirs)) {
      const held = this.book.items[key];
      if (held?.at === item.at && sync.canonical(held.v) !== sync.canonical(item.v))
        held.at = item.at - 1;
    }
    merge(this.book, this.lines, theirs, now, undefined, now, "cloud");
    const times = Object.fromEntries(Object.entries(theirs).map(([key, { at }]) => [key, at]));
    const { items } = pick(this.book, this.lines, times, () => true);
    if (!this.old) sync.noteKnown(this.book, this.lines, "cloud", items);
    this.restart();
    return structuredClone(items);
  };
}

const apple = process.env.PIER_APPLE ?? fileURLToPath(new URL("../../apple", import.meta.url));
const LINK = join(apple, "Shared/Remote/LinkSync.swift");
/** In newer versions LinkSync.swift uses this too. */
const HOLD = join(apple, "Shared/Remote/LinkHold.swift");
/** Newer iPhones keep long lists in files of their own too, in parts. */
const CLOUD = join(apple, "Shared/Remote/CloudSync.swift");
/** The part of CloudSync.swift that reads and writes those files, or nothing in older versions. */
function longFiles(): string {
  const cloud = existsSync(CLOUD) ? readFileSync(CLOUD, "utf8").split("\n") : [];
  const from = cloud.findIndex((line) => line.startsWith("struct LongFiles"));
  if (from < 0) return "";
  return ["import Foundation", ...cloud.slice(from, cloud.indexOf("}", from) + 1)].join("\n");
}
const hasParts = longFiles() !== "";
const tellsEnd = existsSync(LINK) && readFileSync(LINK, "utf8").includes("var beyond");
/** Has the iPhone's half of BUG 902. */
const sparesNews = existsSync(LINK) && readFileSync(LINK, "utf8").includes("isNews");
const TABLE = join(apple, "iOS/Harbor/Core/Remote/LinkSyncTable.swift");
const hasPhone =
  process.platform === "darwin" &&
  existsSync(LINK) &&
  readFileSync(LINK, "utf8").includes("struct LinkClaims") &&
  spawnSync("xcrun", ["--find", "swiftc"]).status === 0;

/** The iPhone's own `list|` line, cut out of its table. */
function phoneLines(): string {
  const table = readFileSync(TABLE, "utf8").split("\n");
  const from = table.findIndex((line) => line.includes('LinkLine(key: "list|"'));
  const to = table.findIndex((line, n) => n > from && /^ {12}\}\)\.joined\b/.test(line));
  assert.ok(from > 0 && to > from, "the list line is no longer there");
  const helpers = table.filter((line) =>
    /^ {4}(private )?static func (tail|isTitle|type)\(/.test(line),
  );
  const meta = table.findIndex((line) => line.includes("static func meta("));
  return [
    "import Foundation",
    "@MainActor enum PhoneLines {",
    ...helpers,
    ...table.slice(meta, meta + 3),
    "static func row(_ item: UserListItem) -> LinkValue {",
    "LinkSync.listRow(id: item.id, type: item.type, name: item.name, poster: item.poster) }",
    "static var lists: LinkLine {",
    ...table.slice(from, to),
    `${table[to].replace(/,$/, "")} }`,
    "}",
  ]
    .join("\n")
    .replaceAll("private static", "static");
}

let run: ChildProcessWithoutNullStreams;
let said: AsyncIterator<string>;
let folder = "";

const hear = async (): Promise<unknown> => {
  const { value, done } = await said.next();
  assert.ok(!done, "the phone stopped");
  return JSON.parse(value);
};
const tell = (what: unknown): void => void run.stdin.write(`${JSON.stringify(what)}\n`);

class Phone implements Device {
  constructor(public name: string) {}
  private ask = async (op: string, more: object = {}): Promise<unknown> => {
    tell({ op, phone: this.name, ...more });
    return hear();
  };
  titles = async () => ((await this.ask("read")) as { ids: string[] }).ids;
  set = async (ids: string[], now: number) => void (await this.ask("set", { ids, now }));
  /** Which account it is on, and how many files with parts of long lists it wrote there last. */
  home = 0;
  parts = 0;
  cloud = async (items: Items, now: number) => {
    const said = await this.ask("cloud", { items, now, home: this.home });
    const { items: news, parts } = said as { items: Items; parts: number };
    this.parts = parts;
    return news;
  };
  meet = async (mac: Mac, now: number): Promise<void> => {
    let word = (await this.ask("meet", { peer: mac.name, now })) as { send?: object } | null;
    while (word?.send) {
      tell(mac.answer(word.send as Record<string, unknown>, this.name, now));
      word = (await hear()) as typeof word;
    }
  };
}

const ids = (from: number, count: number): string[] =>
  Array.from({ length: count }, (_, n) => `tt${1_000_000 + from + n}`);

let homes = 0;

/** Everybody's lists at the start are the same, then `now` goes on by itself. */
class Home {
  file: Items = {};
  now = 1_800_000_000_000;
  constructor(public all: Device[]) {
    homes += 1;
    for (const one of all) if (one instanceof Phone) one.home = homes;
  }
  async start(titles: string[]) {
    await this.change(this.all[0], () => titles);
    await this.rests();
  }
  async change(who: Device, how: (titles: string[]) => string[]) {
    this.now += 60_000;
    await who.set(how(await who.titles()), this.now);
  }
  async gitHub(...who: Device[]): Promise<number> {
    let wrote = 0;
    for (const one of who) {
      this.now += 1000;
      const news = await one.cloud(this.file, this.now);
      wrote += Object.keys(news).length + (one instanceof Phone ? one.parts : 0);
      this.file = { ...this.file, ...news };
    }
    return wrote;
  }
  async meet(phone: Phone, mac: Mac) {
    this.now += 1000;
    await phone.meet(mac, this.now);
  }
  /** Goes round until nobody has news; two devices passing a list on for ever fail here. */
  async rests() {
    for (let round = 0; round < 12; round++) if ((await this.gitHub(...this.all)) === 0) return;
    assert.fail("it never comes to rest");
  }
}

const missing = (want: Iterable<string>, have: string[]): string[] => {
  const held = new Set(have);
  return [...want].filter((id) => !held.has(id));
};

test("two Macs that change a list at the same time keep what was done on both", async () => {
  for (const size of [3, 300, 450]) {
    const [a, b] = [new Mac("a"), new Mac("b")];
    const home = new Home([a, b]);
    await home.start(ids(0, size));
    await home.change(a, (titles) => ["tt1", ...titles.slice(1)]);
    await home.change(b, (titles) => ["tt2", ...titles]);
    await home.rests();
    for (const mac of [a, b]) {
      const titles = await mac.titles();
      assert.deepEqual(missing(["tt1", "tt2", ...ids(1, size - 1)], titles), [], `${size}`);
      assert.ok(!titles.includes("tt1000000"), "taken off on the first");
    }
  }
});

test("a long list loses nothing between two Macs and one with 1.6.0", async () => {
  for (const size of [300, 400, 450, 500, 1000, 1500]) {
    const [a, b, old] = [new Mac("a"), new Mac("b"), new Mac("old", true)];
    const home = new Home([a, b, old]);
    await home.start(ids(0, size));
    const added = ids(500_000, 100);
    await home.change(a, (titles) => [...added, ...titles]);
    await home.gitHub(a, old);
    await home.change(old, (titles) => ["tt3", ...titles]);
    await home.rests();
    assert.deepEqual(missing(["tt3", ...added, ...ids(0, size)], await a.titles()), [], `${size}`);
    await home.change(a, (titles) => titles.filter((id) => id !== added[50]));
    await home.rests();
    for (const mac of [a, b, old])
      assert.ok(!(await mac.titles()).includes(added[50]), `${size}: back on ${mac.name}`);
  }
});

test("titles that only move past what travels stay on, ones taken off don't", async () => {
  for (const size of [300, 450, 500, 1000])
    for (const up of [true, false])
      for (const count of [1, 10, 150]) {
        const what = `${count} of ${size} moved ${up ? "up" : "down"}`;
        const [a, b] = [new Mac("a"), new Mac("b")];
        const home = new Home([a, b]);
        await home.start(ids(0, size));
        const had = await b.titles();
        await home.change(a, (titles) =>
          up
            ? [...titles.slice(-count), ...titles.slice(0, -count)]
            : [...titles.slice(count), ...titles.slice(0, count)],
        );
        const order = await a.titles();
        await home.rests();
        assert.deepEqual(await a.titles(), order, what);
        assert.deepEqual(missing(had, await b.titles()), [], what);
        const sent = (a.book.items["list|big"].v as { items: Array<{ id: string }> }).items;
        const gone = [sent[7].id, sent.at(-1)!.id];
        await home.change(a, (titles) => titles.filter((id) => !gone.includes(id)));
        await home.change(b, (titles) => ["tt3", ...titles]);
        await home.rests();
        const want = ["tt3", ...order.filter((id) => !gone.includes(id))];
        assert.deepEqual([...(await a.titles())].sort(), [...want].sort(), what);
        for (const id of gone) assert.ok(!(await b.titles()).includes(id), `${what}: back`);
      }
});

test("a title past the end that is taken off is gone everywhere (BUG 580)", async () => {
  for (const size of [450, 500, 600])
    for (const pushed of [true, false])
      for (const remover of [0, 1]) {
        const what = `${size}, ${pushed ? "pushed" : "moved"}, taken off on ${remover}`;
        const home = new Home([new Mac("a"), new Mac("b"), new Mac("c")]);
        await home.start(ids(0, size));
        const had = await home.all[0].titles();
        const gone = pushed ? (await home.all[1].titles()).at(-1)! : had[0];
        await home.change(home.all[0], () =>
          pushed ? [...ids(600_000, 150), ...had] : [...had.slice(1), gone],
        );
        await home.rests();
        const all: string[][] = [];
        for (const one of home.all) all.push(await one.titles());
        for (const titles of all) assert.ok(titles.includes(gone), what);
        await home.change(home.all[remover], (titles) => titles.filter((id) => id !== gone));
        await home.rests();
        for (const [n, one] of home.all.entries())
          assert.deepEqual(
            [...(await one.titles())].sort(),
            all[n].filter((id) => id !== gone).sort(),
            `${what}, ${one.name}`,
          );
        await home.change(home.all[0], (titles) => [gone, ...titles]);
        await home.rests();
        for (const one of home.all) assert.ok((await one.titles()).includes(gone), what);
      }
});

test("a title that moves down and up again stays off when it was taken off elsewhere (BUG 662)", async () => {
  for (const size of [510, 520, 600])
    for (const together of [false, true]) {
      const what = `${size} titles, ${together ? "at once" : "one after the other"}`;
      const home = new Home([new Mac("a"), new Mac("b"), new Mac("c")]);
      const [a, , c] = home.all;
      await home.start(ids(0, size));
      const all = await a.titles();
      const had = await c.titles();
      const gone = new Set(all.slice(60, 63));
      const takeOff = () => home.change(c, (titles) => titles.filter((id) => !gone.has(id)));
      if (together) await takeOff();
      await home.change(a, (titles) => [...titles.slice(80), ...titles.slice(0, 80)]);
      if (!together) await takeOff();
      await home.gitHub(a);
      // Up again, while this one hasn't heard that they were taken off.
      await home.change(a, (titles) => [...titles.slice(130), ...titles.slice(0, 130)]);
      await home.rests();
      for (const one of home.all)
        for (const id of await one.titles())
          assert.ok(!gone.has(id), `${what}: back on ${one.name}`);
      const kept = (titles: string[]) => titles.filter((id) => !gone.has(id));
      assert.deepEqual(missing(kept(all), await a.titles()), [], what);
      assert.deepEqual(missing(kept(had), await c.titles()), [], what);
    }
});

/** On a part of a list titles go, and one is put on before the list was filled up again. */
async function putOnWhileFilledUp(whole: () => Device) {
  for (const [size, count] of [
    [520, 25],
    [600, 25],
    [600, 100],
  ])
    for (const isLast of [false, true]) {
      const what = `${size} titles, ${count} off, put on ${isLast ? "last" : "first"}`;
      const home = new Home([whole(), new Mac("b")]);
      const [a, b] = home.all;
      await home.start(ids(0, size));
      const had = await b.titles();
      assert.ok(had.length < size, `${what}: a part`);
      const step = Math.floor(had.length / count);
      const gone = new Set(had.filter((_, n) => n % step === 0));
      await home.change(b, (titles) => titles.filter((id) => !gone.has(id)));
      await home.gitHub(b, a);
      // Before the rest that a sent now is here.
      await home.change(b, (titles) => (isLast ? [...titles, "tt3"] : ["tt3", ...titles]));
      await home.rests();
      for (const one of home.all) {
        const titles = await one.titles();
        assert.ok(titles.includes("tt3"), `${what}: on ${one.name}`);
        assert.ok(!titles.some((id) => gone.has(id)), `${what}: back on ${one.name}`);
      }
      const left = ids(0, size).filter((id) => !gone.has(id));
      assert.deepEqual(missing(left, await a.titles()), [], what);
      await home.change(a, (titles) => titles.filter((id) => id !== "tt3"));
      await home.rests();
      for (const one of home.all)
        assert.ok(!(await one.titles()).includes("tt3"), `${what}: taken off on ${one.name}`);
    }
}

test("a title put on last while the part is filled up again reaches the others (BUG 718)", () =>
  putOnWhileFilledUp(() => new Mac("a")));

test("a 1.6.0 that hasn't heard of new titles yet doesn't take them off (BUG 671)", async () => {
  for (const size of [3, 50, 330])
    for (const off of [false, true])
      for (const before of [false, true]) {
        const what = `${size} titles, ${off ? "one off" : "one on"}, ${before ? "" : "not "}met before`;
        const home = new Home([new Mac("a"), new Mac("b"), new Mac("old", true)]);
        const [a, , old] = home.all;
        await home.start(ids(0, size));
        if (before) {
          await home.change(old, (titles) => ["tt9", ...titles]);
          await home.rests();
        }
        const added = ["tt11", "tt12", "tt13"];
        const want = new Set([...added, ...(await a.titles())]);
        const same = async (when: string) => {
          await home.rests();
          for (const one of home.all)
            assert.deepEqual((await one.titles()).sort(), [...want].sort(), `${what}, ${when}`);
        };
        await home.change(a, (titles) => [...added, ...titles]);
        const gone = (await old.titles())[1];
        await home.change(old, (titles) =>
          off ? titles.filter((id) => id !== gone) : ["tt21", ...titles],
        );
        if (off) want.delete(gone);
        else want.add("tt21");
        await home.gitHub(a, old);
        await same("at once");
        // Now it has them. It may still not have heard of one it leaves out, so that comes back
        // once (BUG 843). Left out again, or sent by the 1.6.0 itself since, it is gone.
        const takeOff = async (id: string, sent = false) => {
          for (const isGone of sent ? [true] : [false, true]) {
            await home.change(old, (titles) => titles.filter((one) => one !== id));
            if (isGone) want.delete(id);
            await same(`${id} ${isGone ? "taken off" : "back once"}`);
          }
        };
        await takeOff("tt12");
        await home.change(old, (titles) => ["tt22", ...titles]);
        want.add("tt22");
        await same("one more on the 1.6.0");
        await takeOff("tt13", true);
        await home.change(a, (titles) => ["tt14", ...titles]);
        want.add("tt14");
        await same("one more");
        await takeOff("tt14");
        await home.change(a, (titles) => ["tt14", ...titles]);
        want.add("tt14");
        await same("put on once more");
        await takeOff("tt14");
      }
});

/** Somebody puts a title on a 1.6.0 and takes it off again, before it hears of a new one. */
async function putOnAndOff(others: () => Device[]) {
  for (const size of [1, 3, 50, 330])
    for (const sent of [false, true]) {
      const what = `${size} titles, ${sent ? "sent in between" : "not sent"}`;
      const home = new Home([...others(), new Mac("old", true)]);
      const old = home.all.at(-1)!;
      await home.start(ids(0, size));
      await home.change(old, (titles) => ["tt9", ...titles]);
      await home.rests();
      await home.change(home.all[0], (titles) => ["tt11", ...titles]);
      await home.gitHub(home.all[0]);
      await home.change(old, (titles) => ["tt21", ...titles]);
      if (sent) {
        await home.gitHub(old);
        await home.change(home.all[0], (titles) => ["tt12", ...titles]);
        await home.gitHub(home.all[0]);
      }
      await home.change(old, (titles) => titles.filter((id) => id !== "tt21"));
      await home.rests();
      const want = ["tt9", "tt11", ...(sent ? ["tt12"] : []), ...ids(0, size)].sort();
      for (const one of home.all)
        assert.deepEqual((await one.titles()).sort(), want, `${what}, ${one.name}`);
    }
}

test("a title put on and taken off on a 1.6.0 takes no other one along (BUG 843)", async () => {
  await putOnAndOff(() => [new Mac("a")]);
  await putOnAndOff(() => [new Mac("a"), new Mac("b")]);
});

/**
 * A title put on `a` and not sent yet, while a list that a 1.6.0 changed for the first time gets
 * its log on `b`. The same when it was sent and the 1.6.0 wrote over it.
 */
async function putOnWhileLogStarts(others: () => Device[], whens: string[]) {
  type Change = (titles: string[]) => string[];
  const add: Change = (titles) => ["tt9", ...titles];
  const off: Change = (titles) => titles.slice(0, -1);
  const both: Change = (titles) => add(off(titles));
  const move: Change = (titles) => [titles.at(-1)!, ...titles.slice(0, -1)];
  const lost: string[] = [];
  for (const size of [3, 50, 330])
    for (const first of [add, off, both])
      for (const second of [add, off, both, move])
        for (const when of whens) {
          const what = `${size} titles, 1.6.0 ${first.name}, then ${second.name}, ${when}`;
          const home = new Home([...others(), new Mac("old", true)]);
          const [a, b, old] = home.all;
          const titles = ids(0, size);
          const [gone, last] = [titles[0], titles.at(-1)!];
          await home.start(titles);
          await home.change(a, (now) => ["tt11", ...now]);
          if (when === "sent before") await home.gitHub(a);
          if (when === "never met") {
            (a as Mac).book.known = {};
            (a as Mac).restart();
          }
          await home.change(old, first);
          await home.gitHub(old);
          // It can't write to GitHub this time.
          if (when === "heard in between") await a.cloud(home.file, (home.now += 1000));
          await home.gitHub(b);
          await home.change(b, (now) => second(now).filter((id) => id !== gone));
          await home.gitHub(b, a, old, b);
          for (const one of home.all) {
            const have = await one.titles();
            if (!have.includes("tt11")) lost.push(`${one.name}: ${what}`);
            assert.ok(!have.includes(gone), `${one.name}, taken off on b: ${what}`);
            // What the 1.6.0 really took off, everybody had, so it stays off.
            const stays = first === add && second !== off && second !== both;
            // A phone with parts may keep it: the 1.6.0 never said that it had it, or it could be cut off.
            const unsure =
              hasParts &&
              first !== add &&
              size > 200 &&
              home.all.some((one) => one instanceof Phone);
            if (!unsure)
              assert.equal(have.includes(last), stays, `${one.name}, the last one: ${what}`);
          }
          await home.change(b, (now) => now.filter((id) => id !== "tt11"));
          await home.rests();
          for (const one of home.all)
            assert.ok(!(await one.titles()).includes("tt11"), `${one.name}, taken off: ${what}`);
        }
  assert.deepEqual(lost, []);
}

test("a title put on isn't lost when a 1.6.0 changed the list meanwhile (BUG 902)", () =>
  putOnWhileLogStarts(
    () => [new Mac("a"), new Mac("b")],
    ["not heard", "heard in between", "sent before", "never met"],
  ));

/** A 1.6.0 with short names, so that all of a list of 700 travels at once. */
const plain = (name: string, old = false): Mac =>
  Object.assign(new Mac(name, old), { film: "Film", picture: () => "" });
const offInFile = (home: Home): string[] => {
  const { log } = home.file["list|big"].v as { log?: { off: Record<string, string[]> } };
  return Object.values(log?.off ?? {}).flat();
};

test("nothing past place 500 of a 1.6.0's list counts as taken off (BUG 956)", async () => {
  for (const size of [501, 502, 640, 700])
    for (const others of [1, 2])
      for (const late of [false, true]) {
        const what = `${size} titles, ${others} new, updated ${late ? "later" : "at once"}`;
        const phone = plain("phone", true);
        const [mac, ...more] = Array.from({ length: others }, (_, n) => plain(`mac ${n}`));
        const home = new Home([phone, mac, ...more]);
        await home.change(phone, () => ids(0, size));
        await home.gitHub(...home.all);
        const want = ["tt11", ...ids(0, size)].sort();
        await home.change(mac, (titles) => ["tt11", ...titles]);
        if (!late) phone.update();
        await home.gitHub(mac);
        assert.deepEqual(offInFile(home), [], what);
        if (late) phone.update();
        await home.rests();
        await home.gitHub(...home.all, ...home.all);
        for (const one of home.all) assert.deepEqual((await one.titles()).sort(), want, what);
        // Really taken off, near the end and before it.
        for (const gone of [ids(0, size)[size - 1], ids(0, size)[499], ids(0, size)[3]]) {
          await home.change(home.all.at(-1)!, (titles) => titles.filter((id) => id !== gone));
          await home.rests();
          want.splice(want.indexOf(gone), 1);
          for (const one of home.all)
            assert.deepEqual((await one.titles()).sort(), want, `${what}, ${gone} off`);
        }
      }
});

/**
 * An older version made the list and may update later. `second` is there all along. An older version
 * keeps only the first 500 of what it gets, and an iPhone may too: they just add nothing back.
 */
async function longListBeside(second: () => Device) {
  for (const size of [40, 700])
    for (const updates of [true, false])
      for (const remover of ["mac", "second", "phone"]) {
        const phone = plain("phone", true);
        const [mac, other] = [plain("mac"), second()];
        const what = `${size} titles, ${updates ? "updated" : "still old"}, ${remover} takes off`;
        const home = new Home([phone, mac, other]);
        await home.change(phone, () => ids(0, size));
        await home.gitHub(phone, mac, other, phone);
        await home.change(mac, (titles) => ["tt11", ...titles]);
        if (updates) phone.update();
        await home.gitHub(mac);
        assert.deepEqual(offInFile(home), [], what);
        await home.rests();
        await home.gitHub(...home.all, ...home.all);
        const want = new Set(["tt11", ...ids(0, size)]);
        const check = async (when: string) => {
          const whole = updates ? [mac, phone] : [mac];
          for (const one of whole)
            assert.deepEqual((await one.titles()).sort(), [...want].sort(), `${what}, ${when}`);
          for (const one of home.all)
            assert.deepEqual(missing(await one.titles(), [...want]), [], `${what}, ${when}`);
          assert.ok(
            offInFile(home).every((id) => !want.has(id)),
            `${what}, ${when}`,
          );
        };
        await check("one on");
        const who = { mac, second: other, phone }[remover]!;
        // What a 1.6.0 takes off a list it only has the first of doesn't count: it can't say so.
        if ((who as Mac).old && size > 500) continue;
        const places = [3, 20, 39, ...(size > 500 ? [498, 499, 600, 699] : [])];
        for (const gone of places.map((place) => ids(place, 1)[0])) {
          if (!(await who.titles()).includes(gone)) continue;
          await home.change(who, (titles) => titles.filter((id) => id !== gone));
          want.delete(gone);
          if (who instanceof Phone && hasParts && ids(500, 200).includes(gone)) {
            // It tells computers what it took off past their end with the next change of the list.
            const next = gone.replace("tt1", "tt2");
            await home.change(who, (titles) => [next, ...titles]);
            want.add(next);
          }
          await home.rests();
          await home.gitHub(...home.all, ...home.all);
          await check(`${gone} off`);
        }
      }
}

test("a 1.6.0's list of 700 stays whole beside a second 1.6.0 or computer (BUG 956)", async () => {
  await longListBeside(() => plain("old", true));
  await longListBeside(() => plain("second"));
});

test("a computer that just took over a 1.6.0's list of 700 takes off only what was taken off (BUG 956)", async () => {
  for (const off of [[], [3, 250], [3, 499, 600]])
    for (const added of off.length ? [[], ["tt11"]] : [["tt11"]])
      for (const closes of [false, true])
        for (const updates of [false, true]) {
          const [phone, mac, fresh] = [plain("phone", true), plain("mac"), plain("fresh")];
          const home = new Home([phone, mac]);
          await home.change(phone, () => ids(0, 700));
          await home.gitHub(phone, mac);
          if (closes) mac.restart();
          const gone = off.map((place) => ids(place, 1)[0]);
          await home.change(mac, (now) => [...added, ...now.filter((id) => !gone.includes(id))]);
          await home.gitHub(mac);
          const what = `${off} off, ${added} on, closed ${closes}, updated ${updates}`;
          assert.deepEqual(offInFile(home).sort(), gone, what);
          if (updates) phone.update();
          await home.rests();
          const want = [...added, ...ids(0, 700).filter((id) => !gone.includes(id))].sort();
          for (const one of updates ? [mac, phone] : [mac])
            assert.deepEqual((await one.titles()).sort(), want, `${one.name}, ${what}`);
          // One that joins now gets what GitHub can hold, and nothing that is off.
          await home.gitHub(fresh);
          const got = await fresh.titles();
          assert.ok(got.length >= 497 && missing(got, want).length === 0, `fresh, ${what}`);
        }
});

test("a 1.6.0 with 500 of 700, changed and closed before it noted that, takes nothing off (BUG 956)", async () => {
  const [phone, mac, other] = [plain("phone", true), plain("mac", true), plain("other")];
  const home = new Home([phone, mac, other]);
  await home.change(phone, () => ids(0, 700));
  await home.gitHub(...home.all);
  assert.equal((await mac.titles()).length, 500);
  const [{ id, name, items }] = mac.lists;
  const added = { ...items[0], id: "tt11" };
  const [gone] = ids(3, 1);
  mac.store.putList(id, { name, items: [added, ...items.filter((item) => item.id !== gone)] });
  mac.update();
  phone.update();
  await home.gitHub(mac);
  assert.deepEqual(offInFile(home), [gone]);
  await home.rests();
  const want = ["tt11", ...ids(0, 700)].filter((one) => one !== gone).sort();
  for (const one of [phone, other]) assert.deepEqual((await one.titles()).sort(), want, one.name);
  assert.deepEqual(missing(await mac.titles(), want), []);
});

test("what a 1.6.0 takes off a list of 700 goes, and nothing else (BUG 956)", async () => {
  const [old, mac] = [plain("old", true), plain("mac")];
  const home = new Home([old, mac]);
  await home.change(old, () => ids(0, 700));
  await home.gitHub(old, mac);
  const gone = [ids(600, 1)[0], ids(20, 1)[0]];
  await home.change(old, (titles) => titles.filter((id) => !gone.includes(id)));
  await home.gitHub(old, mac, old, mac);
  const want = ids(0, 700).filter((id) => !gone.includes(id));
  assert.deepEqual((await mac.titles()).sort(), want);
});

test("what is noted about titles that came back takes no title's place (BUG 843)", () => {
  type List = { items: Array<{ id: string }>; log: { again?: string[] } };
  const fresh = ids(5000, 10);
  let noted = 0;
  for (let length = 5; length < 90; length++) {
    const row = (id: string) => ({ id, type: "movie", name: "n".repeat(length), poster: "" });
    const log = { since: 1000, on: { 2000: fresh }, off: {} };
    // As many as an app sends without the note.
    const all = { name: "Big", items: [...fresh, ...ids(0, 480)].map(row), log };
    const mine = { at: 2000, v: joinLists(undefined, { at: 2000, v: all }, { at: 2000, v: all }) };
    const { items } = mine.v as unknown as List;
    const theirs = { at: 3000, v: { name: "Big", items: items.slice(10) } } as sync.SyncItem;
    const base = { ...knownList(mine), cut: undefined, unseen: fresh };
    const whole = { at: 2000, v: { ...(mine.v as object), more: false } } as sync.SyncItem;
    const both = joinLists(base, whole, theirs);
    const { items: left, log: note } = both as unknown as List;
    assert.equal(left.length, items.length, `names of ${length}`);
    assert.ok(JSON.stringify(both).length <= sync.MAX_VALUE, `names of ${length}`);
    if (note.again) {
      noted++;
      assert.deepEqual(note.again, fresh);
    }
    const same = (a: sync.Json, b: sync.Json) => sync.canonical(a) === sync.canonical(b);
    const next = joinedList(base, whole, theirs, same)!;
    assert.equal(joinedList(undefined, next, next, same), null);
    // An iPhone may have had room for it.
    const phone = { at: next.at + 1, v: { ...(both as object), log: { ...note, again: fresh } } };
    assert.deepEqual(joinedList(undefined, next, phone as sync.SyncItem, same), phone);
  }
  assert.ok(noted > 40, `${noted}`);
});

// BUG 737 of 1.6.1: there a list too long to travel wasn't sent at all, and a change to the shorter
// one the others still had took off what they never saw. Here a part travels, and says so.
for (const old of [false, true])
  test(`a list that grew too long keeps what ${old ? "1.6.0" : "another device"} never heard of (BUG 737)`, async () => {
    for (const [had, size, name] of [
      [2, 600, "The Name of a Film"],
      [450, 600, "The Name of a Film"],
      [300, 490, "A long name ".repeat(12)],
    ] as const) {
      const what = `${had} to ${size}, names of ${name.length}`;
      const [a, b] = [new Mac("a"), new Mac("b", old)];
      a.film = b.film = name;
      const home = new Home([a, b]);
      await home.start(ids(0, had));
      // The other one changes its list before it hears of the rest, and again after.
      await home.change(a, () => ids(0, size));
      await home.change(b, (titles) => ["tt11", ...titles]);
      await home.gitHub(b, a);
      await home.rests();
      assert.deepEqual(missing(["tt11", ...ids(0, size)], await a.titles()), [], what);
      await home.change(b, (titles) => ["tt12", ...titles.filter((id) => id !== "tt1000001")]);
      await home.rests();
      const all = await a.titles();
      assert.deepEqual(missing(["tt11", "tt1000000", ...ids(2, size - 2)], all), [], what);
      // 1.6.0 can't say whether a title was taken off or never came, so that one stays.
      if (!old) assert.ok(all.includes("tt12") && !all.includes("tt1000001"), what);
    }
  });

test("a title put back past the end isn't taken off again by an older removal (BUG 628)", async () => {
  for (const size of [510, 600, 1000])
    // Straight to the end; seen on top here first; on top while the third one hears of it.
    for (const way of [0, 1, 2]) {
      const what = `${size} titles, way ${way}`;
      const home = new Home([new Mac("a"), new Mac("b"), new Mac("c")]);
      const [a, , c] = home.all;
      await home.start(ids(0, size));
      const [back] = await a.titles();
      const toEnd = (titles: string[]) => [...titles.filter((id) => id !== back), back];
      await home.change(a, (titles) => titles.filter((id) => id !== back));
      await home.rests();
      if (way > 0) await home.change(a, (titles) => [back, ...titles]);
      if (way === 2) await home.gitHub(a, c);
      await home.change(a, toEnd);
      for (let round = 0; round < 3; round++) {
        const had: string[][] = [];
        for (const one of home.all) had.push(await one.titles());
        const other = (await c.titles())[20 + round];
        await home.change(c, (titles) => titles.filter((id) => id !== other));
        await home.rests();
        assert.ok((await a.titles()).includes(back), `lost in round ${round}: ${what}`);
        for (const [n, one] of home.all.entries())
          assert.deepEqual(missing(had[n], await one.titles()), [other], `${one.name}, ${what}`);
      }
      // Nearer to the top it is there everywhere, and taken off it goes everywhere.
      await home.change(a, (titles) => [back, ...titles.filter((id) => id !== back)]);
      await home.rests();
      for (const one of home.all) assert.ok((await one.titles()).includes(back), what);
      await home.change(c, (titles) => titles.filter((id) => id !== back));
      await home.rests();
      for (const one of home.all) assert.ok(!(await one.titles()).includes(back), what);
    }
});

test("put back past the end and taken off once more, a title stays off (BUG 628)", async () => {
  for (const seen of [false, true]) {
    const home = new Home([new Mac("a"), new Mac("b"), new Mac("c")]);
    const [a, b] = home.all;
    await home.start(ids(0, 600));
    const [back] = await a.titles();
    await home.change(a, (titles) => titles.filter((id) => id !== back));
    await home.rests();
    if (seen) await home.change(a, (titles) => [back, ...titles]);
    await home.change(a, (titles) => [...titles.filter((id) => id !== back), back]);
    await home.rests();
    assert.ok((await a.titles()).includes(back));
    await home.change(a, (titles) => titles.filter((id) => id !== back));
    await home.rests();
    await home.change(b, (titles) => titles.filter((_, n) => n !== 5));
    await home.rests();
    for (const one of home.all) assert.ok(!(await one.titles()).includes(back), one.name);
  }
});

test("what came and went is still known after the app closed while it was put in place", async () => {
  for (const size of [5, 600]) {
    const [a, b] = [new Mac("a"), new Mac("b")];
    const home = new Home([a, b]);
    await home.start(ids(0, size));
    await home.change(a, (titles) => titles.slice(1));
    await home.gitHub(a);
    let disk = "";
    sync.look(b.book, b.lines, home.now);
    sync.merge(b.book, b.lines, structuredClone(home.file), home.now, (book) => {
      disk = JSON.stringify(book);
    });
    b.book = sync.readBook(disk);
    sync.look(b.book, b.lines, home.now + 1);
    assert.deepEqual(b.book.items, home.file);
  }
});

test("a removal keeps its time when the app closed after the list was written", async () => {
  const run = async (size: number, closes: boolean) => {
    const [b, a] = [new Mac("b"), new Mac("a")];
    const home = new Home([b, a]);
    await home.start(ids(0, size));
    const [off, kept] = (await a.titles()).slice(10, 12);
    await home.change(a, (titles) => titles.filter((id) => id !== off && id !== kept));
    const gone = home.now;
    await home.gitHub(a);
    const sent = structuredClone(home.file);
    // Put back over there, before b takes in that it went.
    await home.change(a, (titles) => [kept, ...titles]);
    if (closes) b.stops(sent, home.now + 1000, true);
    else sync.merge(b.book, b.lines, sync.readItems(sent), home.now + 1000, undefined, 0, "cloud");
    sync.look(b.book, b.lines, home.now + 1400);
    b.restart();
    const { log } = b.book.items["list|big"].v as { log: { off: Record<string, string[]> } };
    assert.deepEqual(Object.entries(log.off), [[String(gone), [off, kept].sort()]], `${size}`);
    home.now += 2000;
    await home.rests();
    const want = ids(0, size).filter((id) => id !== off);
    assert.deepEqual(missing(want, await b.titles()), [], `${size}`);
    assert.ok((await a.titles()).includes(kept), `${size}`);
    for (const one of home.all) assert.ok(!(await one.titles()).includes(off), `${size}`);
    return [await a.titles(), await b.titles()];
  };
  for (const size of [120, 500, 501, 640, 700])
    assert.deepEqual(await run(size, true), await run(size, false), `${size}`);
});

// BUG 600: a list that was once longer than what travels stayed marked as cut off for ever, and
// then nothing an older app took off it counted.
for (const closes of [false, true])
  describe(`a list that was too long once${closes ? ", with the app closing halfway" : ""}`, () => {
    const mac = (name: string) => Object.assign(new Mac(name), { closes });
    const old = () => new Mac("old", true);
    const lists = (home: Home) => Promise.all(home.all.map((one) => one.titles()));

    test("what 1.6.0 takes off it stays off", async () => {
      for (const left of [100, 487]) {
        const home = new Home([mac("a"), mac("b"), old()]);
        await home.start(ids(0, 600));
        await home.change(home.all[0], (titles) => titles.slice(0, left));
        await home.rests();
        for (const titles of await lists(home)) assert.equal(titles.length, left);
        for (const gone of ["tt1000005", "tt9"]) {
          if (gone === "tt9") await home.change(home.all[0], (titles) => [gone, ...titles]);
          await home.rests();
          const takeOff = async () => {
            await home.change(home.all[2], (titles) => titles.filter((id) => id !== gone));
            await home.rests();
          };
          await takeOff();
          // One it may not have heard of comes back once (BUG 843).
          if (gone === "tt9") {
            for (const titles of await lists(home)) assert.ok(titles.includes(gone), `${left}`);
            await takeOff();
          }
          for (const titles of await lists(home)) assert.ok(!titles.includes(gone), `${left}`);
        }
        for (const titles of await lists(home)) assert.equal(titles.length, left - 1);
      }
    });

    test("a device with only a part takes nothing off that it never had", async () => {
      for (const others of [[], [old()]]) {
        const home = new Home([mac("whole"), mac("part"), ...others]);
        await home.start(ids(0, 600));
        const had = await home.all[1].titles();
        assert.ok(had.length < 600);
        await home.change(home.all[1], (titles) => titles.slice(0, 100));
        await home.rests();
        const want = [...had.slice(0, 100), ...missing(ids(0, 600), had)];
        assert.deepEqual(missing(want, await home.all[0].titles()), []);
      }
    });

    test("the mark goes when the device with all of them says so", async () => {
      const home = new Home([mac("whole"), mac("part")]);
      const [whole, part] = home.all as Mac[];
      await home.start(ids(0, 600));
      await home.change(part, (titles) => ["tt9", ...titles]);
      await home.gitHub(part);
      await home.rests();
      await home.change(whole, (titles) => titles.slice(0, 100));
      await home.rests();
      for (const one of [whole, part]) {
        assert.equal((await one.titles()).length, 100, one.name);
        assert.ok(!isCut(one.book.items["list|big"].v), one.name);
        assert.deepEqual(one.book.part, [], one.name);
      }
    });

    test("many titles put on one device while another adds one", async () => {
      const home = new Home([mac("a"), mac("b"), mac("c")]);
      await home.start(ids(0, 100));
      await home.change(home.all[0], (titles) => [...ids(500_000, 500), ...titles]);
      await home.change(home.all[1], (titles) => ["tt9", ...titles]);
      await home.rests();
      const want = ["tt9", ...ids(500_000, 500), ...ids(0, 100)];
      const all = await lists(home);
      assert.deepEqual(missing(want, all[0]), []);
      assert.deepEqual(missing(["tt9", ...ids(0, 100)], all[1]), []);
      await home.change(home.all[1], (titles) => titles.filter((id) => id !== "tt9"));
      await home.rests();
      assert.deepEqual(missing(want, (await lists(home))[0]), ["tt9"]);
    });
  });

test("a book from before this version may hold only a part without saying so", async () => {
  for (const [size, more, part] of [
    [487, false, true],
    [100, true, true],
    [100, false, false],
  ] as const) {
    const one = new Mac("a");
    await one.set(ids(0, size), 1);
    const { part: _, ...before } = structuredClone(one.book);
    if (more) before.items["list|big"].v = { ...(before.items["list|big"].v as object), more };
    assert.deepEqual(sync.readBook(JSON.stringify(before)).part, part ? ["list|big"] : []);
  }
});

test("a part that lost its mark on a 1.6.0 is not sent as the whole list", async () => {
  const one = new Mac("a");
  await one.set(ids(0, 487), 1);
  // As a 1.6.0 left it: a part of 600, and nothing says so.
  const { part: _, ...before } = structuredClone(one.book);
  one.book = sync.readBook(JSON.stringify(before));
  await one.set(ids(0, 100), 2);
  assert.ok(isCut(one.book.items["list|big"].v));
});

describe("with the iPhone's own code", { skip: !hasPhone }, () => {
  before(() => {
    folder = mkdtempSync(join(tmpdir(), "list-sync-"));
    const lines = join(folder, "Lines.swift");
    writeFileSync(lines, phoneLines());
    const parts = longFiles();
    writeFileSync(join(folder, "LongFiles.swift"), parts);
    const fixture = (name: string) =>
      fileURLToPath(new URL(`fixtures/swift-sync/${name}`, import.meta.url));
    const flags = ["swiftc", "-O", "-parse-as-library", "-swift-version", "5"];
    if (parts) flags.push("-D", "PARTS");
    const sources = [
      LINK,
      ...(existsSync(HOLD) ? [HOLD] : []),
      lines,
      join(folder, "LongFiles.swift"),
      fixture("ListStubs.swift"),
      fixture("ListRun.swift"),
    ];
    execFileSync("xcrun", [...flags, "-o", join(folder, "run"), ...sources], { stdio: "pipe" });
    run = spawn(join(folder, "run"));
    run.stderr.pipe(process.stderr);
    said = createInterface({ input: run.stdout })[Symbol.asyncIterator]();
  });
  after(() => {
    run?.kill();
    rmSync(folder, { recursive: true, force: true });
  });

  let count = 0;
  const phone = () => new Phone(`phone${++count}`);

  for (const size of [300, 330, 400, 450, 500, 1000, 1500])
    for (const direct of [true, false])
      test(`${size} titles, ${direct ? "directly" : "through GitHub"}: nothing is lost`, async () => {
        const [iphone, mac, ipad] = [phone(), new Mac("mac"), phone()];
        const home = new Home([iphone, mac, ipad]);
        await home.start(ids(0, size));
        const added = ids(500_000, 100);
        await home.change(iphone, (titles) => [...added, ...titles]);
        await home.change(mac, (titles) => ["tt3", ...titles.filter((id) => id !== "tt1000007")]);
        if (direct) await home.meet(iphone, mac);
        await home.rests();
        const want = ["tt3", ...added, ...ids(0, size)].filter((id) => id !== "tt1000007");
        assert.deepEqual(missing(want, await iphone.titles()), []);
        assert.deepEqual(missing(["tt3", ...added], await mac.titles()), []);
        assert.deepEqual(missing(["tt3", ...added], await ipad.titles()), []);
        for (const one of home.all)
          assert.ok(!(await one.titles()).includes("tt1000007"), `back on ${one.name}`);
        // The Mac keeps what it had itself, also what no longer travels.
        await home.change(mac, (titles) => titles.filter((id) => id !== added[50]));
        if (direct) await home.meet(iphone, mac);
        await home.rests();
        for (const one of home.all)
          assert.ok(!(await one.titles()).includes(added[50]), `back on ${one.name}`);
      });

  test("a Mac that got a shortened list doesn't say it has the whole one", async () => {
    for (const size of [490, 600, 1000]) {
      const [iphone, mac] = [phone(), new Mac("mac")];
      const home = new Home([iphone, mac]);
      await home.start(ids(0, size));
      const [gone] = await mac.titles();
      await home.change(mac, (titles) => titles.slice(1));
      await home.meet(iphone, mac);
      await home.change(mac, (titles) => ["tt3", ...titles]);
      await home.meet(iphone, mac);
      await home.rests();
      const want = ["tt3", ...ids(0, size)].filter((id) => id !== gone);
      assert.deepEqual([...(await iphone.titles())].sort(), want.sort(), `${size}`);
    }
  });

  test("a title put on last on the Mac's part reaches the phone that fills it up (BUG 718)", () =>
    putOnWhileFilledUp(phone));

  test("a title past the end, taken off on one device, goes from all of them", async () => {
    for (const size of [450, 600])
      // An iPhone from before BUG 580 doesn't tell what it takes off there.
      for (const remover of tellsEnd ? [0, 1, 2] : [1]) {
        const home = new Home([phone(), new Mac("mac"), phone()]);
        await home.start(ids(0, size));
        const had = await home.all[0].titles();
        await home.change(home.all[0], () => [...had.slice(1), had[0]]);
        await home.rests();
        await home.change(home.all[remover], (titles) => titles.filter((id) => id !== had[0]));
        await home.rests();
        for (const one of home.all)
          assert.ok(!(await one.titles()).includes(had[0]), `${size}, ${remover}: on ${one.name}`);
        assert.equal((await home.all[0].titles()).length, size - 1);
      }
  });

  test("the last titles of a list of 350, taken off on the Mac, stay off", async () => {
    const start = async () => {
      const home = new Home([phone(), new Mac("mac"), phone()]);
      await home.start(ids(0, 310));
      for (let n = 0; n < 40; n++)
        await home.change(home.all[0], (titles) => [`tt${2_000_000 + n}`, ...titles]);
      await home.rests();
      return { home, had: await home.all[0].titles() };
    };
    const { home, had } = await start();
    await home.change(home.all[1], (titles) => titles.slice(0, -3));
    await home.rests();
    for (const one of home.all) assert.deepEqual(await one.titles(), had.slice(0, -3), one.name);

    // The same from 1.6.0, as its own code sent it. That doesn't say whether it had them all, so
    // the last ones may come back, but nothing else changes (BUG 562).
    const file = new URL("fixtures/sync-1.6.0/list-from-1.6.0.json", import.meta.url);
    const sent = JSON.parse(readFileSync(file, "utf8"));
    const again = await start();
    assert.deepEqual(
      sent.items.map(({ id }: { id: string }) => id),
      again.had.slice(0, -3),
    );
    again.home.now += 60_000;
    again.home.file["list|big"] = { at: again.home.now, v: { ...sent, name: "Big" } };
    await again.home.rests();
    const lists = await Promise.all(again.home.all.map((one) => one.titles()));
    for (const list of lists) {
      assert.deepEqual(list, lists[0]);
      assert.deepEqual(list.slice(0, 347), again.had.slice(0, -3));
    }
  });

  test("many titles moved to the top while the iPad was away, then a change on the Mac", async () => {
    for (const size of [400, 450, 500, 1500]) {
      const [iphone, mac, ipad] = [phone(), new Mac("mac"), phone()];
      const home = new Home([iphone, mac, ipad]);
      await home.start(ids(0, size));
      const added = ids(500_000, 100);
      await home.change(iphone, (titles) => [...added, ...titles]);
      await home.rests();
      await home.change(iphone, (titles) => [...titles.slice(-150), ...titles.slice(0, -150)]);
      await home.gitHub(iphone, mac);
      await home.change(mac, (titles) => ["tt3", ...titles]);
      await home.gitHub(mac, ipad);
      await home.rests();
      const want = ["tt3", ...added, ...ids(0, size)];
      assert.deepEqual(missing(want, await iphone.titles()), [], `${size}`);
    }
  });

  test("a title put on and taken off on a 1.6.0 takes none along that the phone put on (BUG 843)", async () => {
    await putOnAndOff(() => [phone(), new Mac("mac")]);
    await putOnAndOff(() => [new Mac("mac"), phone()]);
  });

  test("a title put on isn't lost beside a phone when a 1.6.0 changed the list meanwhile (BUG 902)", async () => {
    const whens = ["not heard", "heard in between", "sent before"];
    await putOnWhileLogStarts(() => [new Mac("a"), phone()], whens);
    // Without it, an iPhone still takes off what was put on there.
    if (sparesNews) await putOnWhileLogStarts(() => [phone(), new Mac("b")], whens);
  });

  test("a 1.6.0's list of 700 stays whole beside a phone (BUG 956)", () => longListBeside(phone));

  test("the same list from a 1.6.0, heard by two devices that met in between, counts once (BUG 843)", async () => {
    const [iphone, mac, other] = [phone(), new Mac("mac"), new Mac("old", true)];
    const home = new Home([iphone, mac, other]);
    await home.start(ids(0, 5));
    await home.change(mac, (titles) => ["tt11", ...titles]);
    await home.gitHub(mac, iphone);
    await home.change(other, (titles) => [...titles, "tt21"]);
    await home.change(other, (titles) => titles.filter((id) => id !== "tt21"));
    await home.gitHub(other);
    // The phone can't write to GitHub this time.
    await iphone.cloud(home.file, (home.now += 1000));
    await home.meet(iphone, mac);
    await home.gitHub(mac);
    await home.rests();
    for (const one of home.all) assert.ok((await one.titles()).includes("tt11"), one.name);
  });

  test("random evenings on three devices come to rest with the same list", async () => {
    let seed = 563;
    const roll = (below: number): number => {
      seed = (Math.imul(seed, 1_103_515_245) + 12_345) & 0x7fffffff;
      return Math.floor((seed / 0x80000000) * below);
    };
    for (let evening = 0; evening < 40; evening++) {
      const size = [5, 40, 330, 480, 700][evening % 5];
      const [iphone, mac, other] = [phone(), new Mac("mac"), evening % 2 ? new Mac("b") : phone()];
      const home = new Home([iphone, mac, other]);
      await home.start(ids(0, size));
      const on = new Set(ids(0, size));
      let next = 700_000;
      for (let step = 0; step < 12; step++) {
        const who = home.all[roll(3)];
        const kind = roll(5);
        if (kind < 2) {
          const more = ids((next += 50), 1 + roll(5));
          for (const id of more) on.add(id);
          await home.change(who, (titles) => [...more, ...titles]);
        } else if (kind === 2) {
          await home.change(who, (titles) => {
            const gone = titles[roll(Math.min(titles.length, 200))];
            on.delete(gone);
            return titles.filter((id) => id !== gone);
          });
        } else if (kind === 3) await home.gitHub(who);
        else await home.meet(iphone, mac);
      }
      await home.rests();
      const lists = await Promise.all([iphone.titles(), mac.titles(), other.titles()]);
      assert.deepEqual(missing(on, lists.flat()), [], `evening ${evening}: gone everywhere`);
      if (size > 330) continue;
      for (const list of lists)
        assert.deepEqual([...list].sort(), [...on].sort(), `evening ${evening}`);
      assert.deepEqual(lists[1], lists[0]);
      assert.deepEqual(lists[2], lists[0]);
    }
  });
});
