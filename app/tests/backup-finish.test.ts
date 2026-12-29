import assert from "node:assert/strict";
import test from "node:test";
import "./_localstorage-stub.ts";

// One store of one database is all this needs.
const aside = new Map<string, unknown>();
let broken = false;
let stuck = false; // Everything works but deleting.
const later = (request: any, result?: unknown) => {
  request.result = result;
  queueMicrotask(() => request.onsuccess?.());
  return request;
};
const database = {
  close() {},
  createObjectStore() {},
  transaction() {
    const work: any = {
      objectStore: () => ({
        put: (value: unknown, key: string) =>
          later({}, void aside.set(key, structuredClone(value))),
        get: (key: string) => later({}, structuredClone(aside.get(key))),
        clear: () => ((failed = stuck), later({}, stuck ? undefined : aside.clear())),
      }),
    };
    let failed = false;
    setImmediate(() => (failed ? work.onabort() : work.oncomplete()));
    return work;
  },
};
(globalThis as any).indexedDB = {
  open(name: string) {
    const request: any = { error: new Error("no database") };
    if (name !== "pier-restore" || broken) queueMicrotask(() => request.onerror?.());
    else later(request, database);
    return request;
  },
};
let reloads = 0;
Object.defineProperty(globalThis, "location", {
  configurable: true,
  value: { reload: () => void (reloads += 1), href: "http://app.test/", search: "", pathname: "/" },
});

const { applyBackup, backupKeyCount, buildBackup, parseBackup } =
  await import("../src/lib/backup.ts");
const { finishRestore, isRestoreOpen, restoreBackup } = await import("../src/lib/backup-finish.ts");
const { releaseRoster } = await import("../src/lib/restored-roster.ts");
const { setMangaMatch } = await import("../src/lib/manga-match.ts");

const [A, B] = ["p_a1_b2", "p_c3_d4"];
const ROSTER = "harbor.profiles.v1";
const list = (...ids: string[]) => JSON.stringify(ids.map((id) => ({ id, name: id })));
const roster = (...ids: string[]) =>
  JSON.stringify({
    activeId: ids[0],
    // Left out, a second restore only writes in full whose account it is.
    profiles: ids.map((id, i) => ({ id, isPrimary: i === 0, shareStremioWith: null })),
  });

const OPEN = "pier.restore.open.v1";
/** The start doesn't wait until what is left over is deleted. */
const settled = () => new Promise((resolve) => setTimeout(resolve, 5));

type State = Record<string, string>;
const everything = (): State =>
  Object.fromEntries(
    Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)!)
      .sort()
      .map((key) => [key, localStorage.getItem(key)!]),
  );
const put = (state: State) => {
  releaseRoster();
  localStorage.clear();
  for (const [key, value] of Object.entries(state)) localStorage.setItem(key, value);
};
/** What says when something was restored differs by nature. */
const lasting = (state: State) =>
  Object.fromEntries(Object.entries(state).filter(([key]) => !key.includes("tvlink.cleared")));

async function fileFrom(state: State, whole: boolean) {
  put(state);
  const made = await buildBackup();
  const read = parseBackup(JSON.stringify({ ...made, ...(whole ? { sections: undefined } : {}) }));
  assert.ok(read.ok);
  return read.backup;
}
const saved: State = {
  [ROSTER]: roster(A, B),
  [`harbor.watchlist.v1.${A}`]: list("tt1", "tt2"),
  [`harbor.watchlist.v1.${B}`]: list("tt5"),
  [`harbor.cw.dismissed.private.v1.${A}`]: '{"tt8":1}',
  "harbor.settings.shared": '{"tmdbKey":"file","_savedAt":1}',
  "harbor.settings": '{"tmdbKey":"file","_savedAt":1,"_savedSource":"harbor.settings.shared"}',
};
/** What the app keeps for one person, under the app's own name. */
localStorage.clear();
setMangaMatch(A, "mal", "madeup", "7", "Made up");
const match = { [localStorage.key(0)!]: localStorage.getItem(localStorage.key(0)!)! };
localStorage.clear();
const now: State = {
  [ROSTER]: roster(A),
  [`harbor.watchlist.v1.${A}`]: list("tt3"),
  [`harbor.cw.dismissed.private.v1.${A}`]: '{"tt9":1}',
  "harbor.reminders.v1": '[{"metaId":"tt7"}]',
  ...match,
  "harbor.settings.shared": '{"tmdbKey":"here","_savedAt":2}',
  "harbor.settings": '{"tmdbKey":"here","_savedAt":2,"_savedSource":"harbor.settings.shared"}',
};

for (const whole of [true, false])
  test(`closed after any single write${whole ? ", a file without parts" : ""}: the next start finishes it`, async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: 1_800_000_000_000 });
    const file = await fileFrom(saved, whole);
    put(now);
    const moments: Array<{ here: State; aside: Array<[string, unknown]> }> = [];
    const { setItem, removeItem } = localStorage;
    const watched =
      (write: (...args: any[]) => void) =>
      (...args: any[]) => {
        write.apply(localStorage, args);
        moments.push({ here: everything(), aside: [...aside] });
      };
    Object.assign(localStorage, { setItem: watched(setItem), removeItem: watched(removeItem) });
    try {
      await restoreBackup(file);
    } finally {
      Object.assign(localStorage, { setItem, removeItem });
    }
    const done = lasting(everything());
    assert.equal(aside.size, 0);
    assert.equal(isRestoreOpen(), false);
    assert.deepEqual(
      JSON.parse(done[`harbor.watchlist.v1.${A}`]).map(({ id }: { id: string }) => id),
      ["tt3", "tt1", "tt2"],
    );
    assert.equal(JSON.parse(done["harbor.settings"]).tmdbKey, "file");
    assert.ok(moments.length > 8, String(moments.length));
    for (const [i, moment] of moments.entries()) {
      // Nobody is ever gone, not even before the next start.
      const people = JSON.parse(moment.here[ROSTER]).profiles.map(({ id }: { id: string }) => id);
      assert.ok(people.includes(A), `write ${i}`);
      put(moment.here);
      aside.clear();
      for (const [key, value] of moment.aside) aside.set(key, value);
      const before = reloads;
      const open = isRestoreOpen();
      assert.equal(await finishRestore(), open);
      await settled();
      assert.equal(reloads, before + (open ? 1 : 0));
      // Closed before the first write of the restore itself: all is as it was.
      const untouched = open && moment.aside.length === 0 && i === 0;
      assert.deepEqual(lasting(everything()), untouched ? lasting(now) : done, `write ${i}`);
      assert.equal(aside.size, 0);
    }
  });

test("nothing is open: the start goes on, and nothing is read", async () => {
  put(now);
  const before = reloads;
  assert.equal(await finishRestore(), false);
  await settled();
  assert.equal(reloads, before);
  assert.deepEqual(everything(), now);
});

test("a restore that can't be finished doesn't keep the app from starting", async () => {
  put({ ...now, "pier.restore.open.v1": "1" });
  broken = true;
  for (let i = 0; i < 4; i++) assert.equal(await finishRestore(), true, String(i));
  assert.equal(await finishRestore(), false);
  await settled();
  broken = false;
  assert.equal(await finishRestore(), false);
  await settled();
  assert.deepEqual(everything(), now);
});

test("where nothing can be kept aside a restore works as before", async () => {
  const file = await fileFrom(saved, false);
  put(now);
  broken = true;
  await restoreBackup(file);
  broken = false;
  assert.equal(isRestoreOpen(), false);
  assert.equal(JSON.parse(localStorage.getItem(ROSTER)!).profiles.length, 2);
});

const people = () => JSON.parse(localStorage.getItem(ROSTER)!).profiles.length;

test("a kept backup that can't be deleted is deleted at a later start, and restored only once", async () => {
  const file = await fileFrom(saved, false);
  put(now);
  stuck = true;
  aside.clear();
  await restoreBackup(file);
  assert.equal(people(), 2);
  // Written by someone after the restore: another restore would change it.
  put({ ...now, [OPEN]: localStorage.getItem(OPEN)! });
  aside.set("backup", file);
  const before = reloads;
  for (let i = 0; i < 5; i++) {
    assert.equal(await finishRestore(), false);
    await settled();
    assert.equal(localStorage.getItem(OPEN), "0", "still to be deleted");
    assert.equal(aside.size, 1);
  }
  stuck = false;
  assert.equal(await finishRestore(), false);
  await settled();
  assert.equal(aside.size, 0);
  assert.equal(reloads, before);
  assert.deepEqual(everything(), now);
});

test("a restore that is finished at the start but can't be deleted isn't done again", async () => {
  const file = await fileFrom(saved, false);
  put({ ...now, [OPEN]: "1" });
  aside.set("backup", file);
  stuck = true;
  assert.equal(await finishRestore(), true);
  assert.equal(people(), 2);
  const done = everything();
  assert.equal(await finishRestore(), false);
  await settled();
  assert.deepEqual(everything(), done);
  assert.equal(done[OPEN], "0");
  stuck = false;
  await finishRestore();
  await settled();
  assert.equal(aside.size, 0);
  assert.equal(localStorage.getItem(OPEN), null);
});

test("a kept backup without a mark is deleted at the start and never used", async () => {
  const file = await fileFrom(saved, false);
  put(now);
  aside.set("backup", file);
  const before = reloads;
  assert.equal(await finishRestore(), false);
  await settled();
  assert.equal(aside.size, 0);
  assert.equal(reloads, before);
  assert.deepEqual(everything(), now);
});

test("an older kept backup is gone before a new restore is marked", async () => {
  const file = await fileFrom(saved, false);
  const older = await fileFrom({ ...saved, [ROSTER]: roster("p_e5_f6") }, false);
  put(now);
  aside.set("backup", older);
  const { setItem } = localStorage;
  const kept: unknown[] = [];
  localStorage.setItem = (key: string, value: string) => {
    if (key === OPEN && value === "1") kept.push(aside.get("backup"));
    setItem.call(localStorage, key, value);
  };
  await restoreBackup(file);
  // Can't be deleted: then this restore isn't marked, so a start in between can't use the older one.
  aside.set("backup", older);
  stuck = true;
  await restoreBackup(file);
  stuck = false;
  localStorage.setItem = setItem;
  assert.deepEqual(kept, [undefined]);
  await finishRestore();
  await settled();
  assert.equal(aside.size, 0);
  assert.ok(!localStorage.getItem(ROSTER)!.includes("p_e5_f6"));
});

for (const [what, text] of Object.entries({
  damaged: roster(A, B).slice(0, 40),
  empty: '{"activeId":"p_a1_b2","profiles":[]}',
  "half readable": `{"activeId":"${A}","profiles":[{"id":"${A}"},null]}`,
  "without names for its people": '{"activeId":"x","profiles":[{"name":"Sam"}]}',
}))
  test(`a ${what} list of profiles in a file changes nothing here`, async () => {
    for (const whole of [true, false]) {
      const file = await fileFrom(saved, whole);
      file.data[ROSTER] = text;
      put(now);
      assert.equal(backupKeyCount(file), 0);
      await assert.rejects(applyBackup(file));
      await assert.rejects(restoreBackup(file));
      assert.deepEqual(everything(), now);
      assert.equal(aside.size, 0);
    }
  });
