import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { beforeEach, test } from "node:test";
import "./_localstorage-stub.ts";

// The server keeps exactly the list it is sent. A second computer sent only its own collections,
// and the first one's were gone from the community page.
const endpoint = new URL("../src/lib/config/endpoints.ts", import.meta.url).href;
const themeAuth = new URL("../src/lib/theme-auth.ts", import.meta.url).href;
const hook = registerHooks({
  load(url, context, next) {
    if (url === themeAuth)
      return {
        format: "module",
        shortCircuit: true,
        source:
          "export const authToken = () => 'fixture'; export const currentAuthor = () => ({ handle: globalThis.signedInAs });",
      };
    return url === endpoint
      ? {
          format: "module-typescript",
          shortCircuit: true,
          source: `import.meta.env = {};\n${readFileSync(new URL(url), "utf8")}`,
        }
      : next(url, context);
  },
});
const { setCollectionPublication } = await import("../src/lib/collection-publication.ts");
const { publishCollections } = await import("../src/lib/social/collections-sync.ts");
hook.deregister();
const {
  createCollection,
  getCollection,
  placeSyncedCollections,
  renameCollection,
  setCollectionDescription,
  toggleInCollection,
} = await import("../src/lib/collections.ts");

const KEY = "harbor.collections.a";
const profile = { activeId: "a", settingsLinked: false } as any;
const film = (id: string, type = "movie") => ({ id, type, name: id });
const list = (id: string, more: object = {}) => ({
  id,
  name: id,
  items: [film("tt1")],
  createdAt: 1,
  updatedAt: 10,
  ...more,
});
let account: any[] | null;
let sends = 0;
let reading = true;
Object.assign(globalThis.window, {
  location: { hostname: "fixture.invalid", origin: "https://fixture.invalid" },
});
globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
  if (init?.method === "PATCH") {
    sends += 1;
    account = JSON.parse(String(init.body)).collections;
    return new Response(JSON.stringify({ collections: account }));
  }
  if (!reading) return new Response("busy", { status: 503 });
  if (!account) return new Response("none", { status: 404 });
  const handle = (globalThis as any).signedInAs;
  return new Response(JSON.stringify({ isOwner: true, handle, collections: account }));
}) as typeof fetch;
const here = () => JSON.parse(localStorage.getItem(KEY)!);
const hold = (...entries: object[]) => localStorage.setItem(KEY, JSON.stringify(entries));
const ids = () => account!.map((entry) => entry.id).sort();
const of = (id: string) => account!.find((entry) => entry.id === id);
const share = (collectionId: string, shared = true) =>
  setCollectionPublication({ collectionId, shared, profile, token: "fixture" });

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem(
    "harbor.profiles.v1",
    JSON.stringify({ activeId: "a", profiles: [{ id: "a", settingsLinked: false }] }),
  );
  account = [];
  sends = 0;
  reading = true;
  (globalThis as any).signedInAs = "me";
});

test("sharing on a second computer keeps what the first one shared", async () => {
  account = [list("first", { shared: true, description: "Mine" })];
  hold(list("second"));
  await share("second");
  assert.deepEqual(ids(), ["first", "second"]);
  assert.equal(of("first").description, "Mine");
  assert.equal(here()[0].shared, true);
});

test("an edit on a second computer keeps the rest of the page, shared as it was", async () => {
  account = [list("first", { shared: true }), list("both", { shared: true })];
  // What came through the devices' own link: no share mark.
  const before = list("both");
  hold({ ...before, name: "New name", updatedAt: 20 });
  await (publishCollections as any)({ id: "both", agreed: { current: before } });
  assert.deepEqual(ids(), ["both", "first"]);
  assert.equal(of("both").name, "New name");
  assert.equal(of("both").shared, true);
});

test("a bare copy takes its text over from the account and never empties it", async () => {
  account = [
    list("both", {
      shared: true,
      description: "The text",
      items: [film("tt1"), film("manga:1", "manga")],
    }),
  ];
  const before = list("both");
  hold({ ...before, items: [film("tt1"), film("tt2")], updatedAt: 20 });
  await (publishCollections as any)({ id: "both", agreed: { current: before } });
  assert.equal(of("both").description, "The text");
  assert.deepEqual(
    of("both")
      .items.map((item: any) => item.id)
      .sort(),
    ["manga:1", "tt1", "tt2"],
  );
  assert.equal(here()[0].description, "The text");
  assert.equal(here()[0].shared, true);
});

test("what is taken out here goes from the page too", async () => {
  const before = list("one", { shared: true, items: [film("tt1"), film("tt2")] });
  account = [before];
  hold({ ...before, items: [film("tt2")], updatedAt: 20 });
  await (publishCollections as any)({ id: "one", agreed: { current: before } });
  assert.deepEqual(
    of("one").items.map((item: any) => item.id),
    ["tt2"],
  );
});

test("switching sharing off takes only that one off the page", async () => {
  account = [list("first", { shared: true }), list("mine", { shared: true })];
  hold(list("mine", { shared: true }));
  await share("mine", false);
  assert.deepEqual(
    account.filter((entry) => entry.shared).map((entry) => entry.id),
    ["first"],
  );
  assert.equal(here()[0].shared, false);
});

test("the first collection somebody shares is published without a page", async () => {
  account = null;
  hold(list("one"));
  await share("one");
  assert.deepEqual(ids(), ["one"]);
});

test("nothing is sent while the page can't be read", async () => {
  account = [list("first", { shared: true })];
  reading = false;
  hold(list("second"));
  await assert.rejects(share("second"));
  assert.equal(sends, 0);
  assert.deepEqual(ids(), ["first"]);
  assert.notEqual(here()[0].shared, true);
});

const titles = (id: string) =>
  of(id)
    .items.map((item: any) => item.id)
    .sort();

for (const marked of [true, false])
  test(`a second edit here keeps what the first computer added, share mark here: ${marked}`, async () => {
    const shared = list("both", { shared: true });
    account = [{ ...shared, items: [film("tt1"), film("tt3")], name: "Newer", updatedAt: 15 }];
    hold(marked ? shared : list("both"));
    const agreed = { current: getCollection("both") };
    toggleInCollection("both", film("tt4") as any);
    await publishCollections({ id: "both", agreed });
    assert.deepEqual(titles("both"), ["tt1", "tt3", "tt4"]);
    toggleInCollection("both", film("tt5") as any);
    await publishCollections({ id: "both", agreed });
    assert.deepEqual(titles("both"), ["tt1", "tt3", "tt4", "tt5"]);
    // The page closed and opened again.
    setCollectionDescription("both", "Text");
    const later = { current: getCollection("both") };
    toggleInCollection("both", film("tt3") as any);
    await publishCollections({ id: "both", agreed: later });
    assert.deepEqual(titles("both"), ["tt1", "tt4", "tt5"], "taking one off still works");
    assert.equal(of("both").name, "Newer");
  });

test("an edit made while the page is being sent stays", async () => {
  const start = list("both", { shared: true });
  account = [{ ...start, items: [film("tt1"), film("tt3")], updatedAt: 15 }];
  hold(start);
  const agreed = { current: getCollection("both") };
  toggleInCollection("both", film("tt4") as any);
  const sending = publishCollections({ id: "both", agreed });
  const send = globalThis.fetch;
  globalThis.fetch = (async (url: any, init: any) => {
    if (init?.method === "PATCH") {
      toggleInCollection("both", film("tt5") as any);
      toggleInCollection("both", film("tt1") as any);
      renameCollection("both", "Typed meanwhile");
    }
    return send(url, init);
  }) as typeof fetch;
  await sending;
  globalThis.fetch = send;
  await publishCollections({ id: "both", agreed });
  assert.deepEqual(titles("both"), ["tt3", "tt4", "tt5"]);
  assert.equal(of("both").name, "Typed meanwhile");
});

test("sharing it again keeps what the first computer added for the next edit", async () => {
  const start = list("both", { shared: true });
  account = [{ ...start, items: [film("tt1"), film("tt3")], updatedAt: 15 }];
  hold(start);
  await share("both");
  const agreed = { current: getCollection("both") };
  toggleInCollection("both", film("tt4") as any);
  await publishCollections({ id: "both", agreed });
  assert.deepEqual(titles("both"), ["tt1", "tt3", "tt4"]);
});

test("a computer whose clock is behind loses nothing and is still seen as the later one", async () => {
  const ahead = Date.now() + 60_000;
  const start = list("both", { shared: true });
  account = [{ ...start, items: [film("tt1"), film("tt3")], updatedAt: ahead }];
  hold(start);
  const agreed = { current: getCollection("both") };
  toggleInCollection("both", film("tt4") as any);
  await publishCollections({ id: "both", agreed });
  assert.ok(of("both").updatedAt > ahead);
  toggleInCollection("both", film("tt5") as any);
  await publishCollections({ id: "both", agreed: { current: getCollection("both") } });
  assert.deepEqual(titles("both"), ["tt1", "tt3", "tt4", "tt5"]);
});

/** Two computers with a storage each. The second one knows the collection from the devices' link. */
async function twoComputers() {
  const profiles = localStorage.getItem("harbor.profiles.v1")!;
  const stores: Record<string, string>[] = [{ "harbor.profiles.v1": profiles }, {}];
  let at = 0;
  const go = (to: number) => {
    stores[at] = {};
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i)!;
      stores[at][key] = localStorage.getItem(key)!;
    }
    localStorage.clear();
    for (const [key, value] of Object.entries(stores[to])) localStorage.setItem(key, value);
    at = to;
  };
  const id = createCollection("Both")!;
  toggleInCollection(id, film("tt1") as any);
  await share(id);
  const { name, items, createdAt, updatedAt } = getCollection(id)!;
  stores[1] = { "harbor.profiles.v1": profiles };
  go(1);
  placeSyncedCollections([{ id, name, items, createdAt, updatedAt }]);
  const send = () => publishCollections({ id, agreed: { current: getCollection(id) } });
  /** Opens the page, puts one title in or takes it out, and sends. */
  const edit = (title: string) => {
    const agreed = { current: getCollection(id) };
    toggleInCollection(id, film(title) as any);
    return publishCollections({ id, agreed });
  };
  const menu = (title: string) => toggleInCollection(id, film(title) as any);
  return { id, go, send, edit, menu };
}

test("a title saved here and never sent does not cost the other computer's title", async () => {
  const { id, go, edit, menu } = await twoComputers();
  await go(0);
  await edit("tt3");
  go(1);
  menu("tt4");
  await edit("tt5");
  assert.deepEqual(titles(id), ["tt1", "tt3", "tt4", "tt5"], "nothing agreed on before");
  go(0);
  await edit("tt6");
  go(1);
  menu("tt7");
  menu("tt1");
  await edit("tt8");
  assert.deepEqual(titles(id), ["tt3", "tt4", "tt5", "tt6", "tt7", "tt8"]);
});

test("the same after a send that failed, with the page opened again", async () => {
  const { id, go, send, edit } = await twoComputers();
  await send();
  go(0);
  await edit("tt3");
  await edit("tt1");
  go(1);
  reading = false;
  await assert.rejects(edit("tt4"));
  reading = true;
  await edit("tt5");
  assert.deepEqual(titles(id), ["tt3", "tt4", "tt5"]);
});

test("what was agreed on with one account says nothing about another", async () => {
  const { id, edit } = await twoComputers();
  await edit("tt2");
  (globalThis as any).signedInAs = "other";
  account = [{ ...getCollection(id)!, items: [film("tt9")], updatedAt: Date.now() + 1000 }];
  await edit("tt3");
  assert.deepEqual(titles(id), ["tt1", "tt2", "tt3", "tt9"]);
});

test("a copy that could not be saved here agreed on nothing", async () => {
  const { id, go, send, edit } = await twoComputers();
  await send();
  go(0);
  await edit("tt3");
  go(1);
  const agreed = { current: getCollection(id) };
  toggleInCollection(id, film("tt4") as any);
  const keep = localStorage.setItem;
  const full = () => {
    throw new Error("full");
  };
  Object.defineProperty(localStorage, "setItem", { configurable: true, value: full });
  await publishCollections({ id, agreed });
  Object.defineProperty(localStorage, "setItem", { configurable: true, value: keep });
  assert.deepEqual(titles(id), ["tt1", "tt3", "tt4"]);
  toggleInCollection(id, film("tt5") as any);
  await publishCollections({ id, agreed });
  assert.deepEqual(titles(id), ["tt1", "tt3", "tt4", "tt5"]);
});

test("random days on two computers lose nothing and bring nothing back", async () => {
  let seed = 7;
  const chance = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  for (let day = 0; day < 60; day++) {
    localStorage.clear();
    localStorage.setItem(
      "harbor.profiles.v1",
      JSON.stringify({ activeId: "a", profiles: [{ id: "a", settingsLinked: false }] }),
    );
    account = [];
    const { id, go, send, edit, menu } = await twoComputers();
    await send();
    const want = new Set(["tt1"]);
    const log: string[] = [];
    let next = 10;
    for (let step = 0; step < 14; step++) {
      const pc = chance() < 0.5 ? 0 : 1;
      go(pc);
      const held = getCollection(id)!.items;
      const off = held.length > 1 && chance() < 0.35;
      const title = off ? held[Math.floor(chance() * held.length)].id : `tt${next++}`;
      if (off) want.delete(title);
      else want.add(title);
      const how = chance();
      log.push(`${pc}${off ? "-" : "+"}${title}${how < 0.3 ? " menu" : how < 0.5 ? " fails" : ""}`);
      if (how < 0.3) menu(title);
      else {
        reading = how >= 0.5;
        await edit(title).catch(() => {});
        reading = true;
      }
    }
    for (const pc of [0, 1]) {
      go(pc);
      await send();
    }
    assert.deepEqual(titles(id), [...want].sort(), log.join(", "));
  }
});
