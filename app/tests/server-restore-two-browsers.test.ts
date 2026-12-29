import assert from "node:assert/strict";
import test from "node:test";
import "./_localstorage-stub.ts";
import { releaseRoster } from "../src/lib/restored-roster.ts";
import { asLocalStorage, ServerStorage, type Items } from "../src/lib/server/storage.ts";

const OPEN = "pier.restore.open.v1";
const later = (request: any, result?: unknown) => {
  request.result = result;
  queueMicrotask(() => request.onsuccess?.());
  return request;
};

/** What the server holds for everybody. */
let server: Items = {};
let rev = 0;
(globalThis as any).Storage ??= class {};
(globalThis as any).fetch = async (_url: string, { body }: { body: string }) => {
  const results = JSON.parse(body).writes.map(
    ({ name, value }: { name: string; value: string | null }) => {
      rev += 1;
      if (value === null) delete server[name];
      else server[name] = [rev, value];
      return { ok: true, rev };
    },
  );
  return new Response(JSON.stringify({ results }), {
    headers: { "content-type": "application/json" },
  });
};
let reloads = 0;
Object.defineProperty(globalThis, "location", {
  configurable: true,
  value: { reload: () => void (reloads += 1), href: "http://app.test/", search: "", pathname: "/" },
});

/** One browser: what it keeps for itself stays when its page is closed and opened again. */
function browser(name: string) {
  const own = new Map<string, string>();
  const aside = new Map<string, unknown>();
  const storage = {
    getItem: (key: string) => own.get(key) ?? null,
    setItem: (key: string, value: string) => void own.set(key, value),
    removeItem: (key: string) => void own.delete(key),
    key: (i: number) => [...own.keys()][i] ?? null,
    get length() {
      return own.size;
    },
  } as Storage;
  const database = {
    close() {},
    createObjectStore() {},
    transaction() {
      const work: any = {
        objectStore: () => ({
          put: (value: unknown, key: string) => later({}, void aside.set(key, value)),
          get: (key: string) => later({}, structuredClone(aside.get(key))),
          clear: () => later({}, aside.clear()),
        }),
      };
      setImmediate(() => work.oncomplete());
      return work;
    },
  };
  const open = () => {
    releaseRoster(); // A page of its own.
    const store = new ServerStorage(storage, name);
    store.fill(rev, structuredClone(server));
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: asLocalStorage(store),
    });
    (globalThis as any).indexedDB = {
      open: (db: string) => {
        const request: any = { error: new Error("no database") };
        if (db === "pier-restore") return later(request, database);
        queueMicrotask(() => request.onerror?.());
        return request;
      },
    };
    return store;
  };
  return { aside, open };
}

browser("made-up").open();
const { buildBackup } = await import("../src/lib/backup.ts");
const { finishRestore, isRestoreOpen, restoreBackup } = await import("../src/lib/backup-finish.ts");

const ID = "p_a1_b2";
const LIST = `harbor.watchlist.v1.${ID}`;
const list = (...ids: string[]) => JSON.stringify(ids.map((id) => ({ id, name: id })));
const titles = () => JSON.parse(server[LIST][1]).map(({ id }: { id: string }) => id);
const settled = () => new Promise((resolve) => setTimeout(resolve, 5));

/** Two browsers, and the first one is closed right after it began a restore. */
async function leftOpen() {
  server = {};
  reloads = 0;
  const [first, second] = [browser("first"), browser("second")];
  const store = first.open();
  localStorage.setItem(
    "harbor.profiles.v1",
    JSON.stringify({ activeId: ID, profiles: [{ id: ID, isPrimary: true }] }),
  );
  localStorage.setItem(LIST, list("tt1", "tt2"));
  const file = await buildBackup();
  localStorage.setItem(LIST, list("tt3"));
  localStorage.setItem(OPEN, "1");
  first.aside.set("backup", file);
  await store.save();
  return { first, second, file };
}

test("a restore left open in one browser is not ended by another one, and is finished when the first comes back", async () => {
  const { first, second, file } = await leftOpen();
  let store = second.open();
  assert.equal(isRestoreOpen(), false);
  assert.equal(await finishRestore(), false);
  await settled();
  await store.save();
  assert.equal(reloads, 0);

  // It can restore something itself meanwhile, and that ends only its own.
  await restoreBackup({ ...file, data: { ...file.data, [LIST]: list("tt4") } });
  await store.save();
  assert.deepEqual([isRestoreOpen(), second.aside.size], [false, 0]);

  store = first.open();
  assert.equal(isRestoreOpen(), true);
  assert.equal(await finishRestore(), true);
  await store.save();
  assert.deepEqual([reloads, isRestoreOpen(), first.aside.size], [1, false, 0]);
  assert.deepEqual(titles().sort(), ["tt1", "tt2", "tt3", "tt4"]);
  assert.ok(!(OPEN in server), "the server never holds the mark");

  store = first.open();
  assert.equal(await finishRestore(), false, "only once");
});

test("when the first browser never comes back, the other one works as ever and keeps its changes", async () => {
  const { second } = await leftOpen();
  for (const ids of [["tt3", "tt5"], ["tt5"], []]) {
    const store = second.open();
    assert.equal(await finishRestore(), false);
    await settled();
    localStorage.setItem(LIST, list(...ids));
    await store.save();
    second.open();
    assert.deepEqual(JSON.parse(localStorage.getItem(LIST)!), JSON.parse(list(...ids)));
    assert.deepEqual(titles(), ids);
  }
  assert.equal(reloads, 0);
});
