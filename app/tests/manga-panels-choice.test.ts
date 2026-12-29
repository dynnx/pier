import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";

const store = new Map<string, string>();
Object.assign(globalThis, {
  localStorage: {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
    removeItem: (key: string) => void store.delete(key),
  },
});
const prefs = await import("../src/lib/manga/reading-prefs.ts");
const usual = await import("../src/views/manga/manga-reader/reader-prefs.ts");
const { createWheelSteps } = await import("../src/lib/manga/panels/wheel.ts");
const { PanelReader } = await import("../src/lib/manga/panels/reader.ts");

beforeEach(() => {
  store.clear();
  prefs.setMangaReadingPrefs({ modes: {}, directions: {}, panels: {} });
});

test("panel by panel is kept per title as single pages, which older versions know", () => {
  prefs.setTitleLayout("a:1", { mode: "paged", panels: true });
  const kept = prefs.getMangaReadingPrefs();
  assert.equal(kept.panels["a:1"], true);
  assert.equal(kept.modes["a:1"], "paged");
  prefs.setTitleLayout("a:1", { direction: "ltr" });
  assert.equal(prefs.getMangaReadingPrefs().panels["a:1"], true);
  prefs.setTitleLayout("a:2", { mode: "double" });
  prefs.setTitleLayout("a:1", { mode: "paged" });
  assert.deepEqual(prefs.getMangaReadingPrefs().panels, {});
});

test("the usual layout holds it only for single pages", () => {
  assert.equal(usual.usualPanels(usual.loadPrefs()), false);
  usual.saveUsualLayout("paged", true);
  assert.equal(usual.usualPanels(usual.loadPrefs()), true);
  // An older version changes the mode and keeps what it does not know.
  store.set(usual.PREFS_KEY, JSON.stringify({ ...usual.loadPrefs(), mode: "double" }));
  assert.equal(usual.usualPanels(usual.loadPrefs()), false);
  usual.saveUsualLayout("paged");
  assert.equal(usual.usualPanels(usual.loadPrefs()), false);
  usual.saveUsualLayout("paged", true);
  usual.saveUsualLayout(null);
  assert.equal(usual.usualPanels(usual.loadPrefs()), false);
  store.set(usual.PREFS_KEY, JSON.stringify({ mode: "paged" }));
  assert.equal(usual.usualPanels(usual.loadPrefs()), false);
});

test("damaged settings are left out instead of breaking the reader", async () => {
  store.set(
    "harbor.bp.manga.v1",
    JSON.stringify({ panels: null, modes: null, directions: 3, strips: {}, gap: true }),
  );
  const again = await import(`../src/lib/manga/reading-prefs.ts?damaged`);
  const held = again.getMangaReadingPrefs();
  assert.deepEqual([held.panels, held.modes, held.directions, held.strips], [{}, {}, {}, []]);
  assert.equal(held.gap, true);
});

test("a wheel moves one panel for a notch or a push, and never on its own", () => {
  const notch = createWheelSteps();
  assert.equal(notch(120, 1000), "next");
  assert.equal(notch(120, 1300), "next");
  assert.equal(notch(-120, 1600), "prev");
  const push = createWheelSteps();
  let steps = 0;
  for (let i = 0; i < 60; i += 1) {
    const delta = i < 6 ? 8 + i * 12 : 70 * 0.92 ** (i - 6);
    if (push(delta, 5000 + i * 16)) steps += 1;
  }
  assert.equal(steps, 1);
  const even = createWheelSteps();
  let notches = 0;
  for (let i = 0; i < 10; i += 1) if (even(100, 9000 + i * 60)) notches += 1;
  assert.ok(notches >= 2 && notches <= 4, String(notches));
  assert.equal(createWheelSteps()(3, 100), null);
  // Smaller notches count the same, as on a scaled screen.
  const small = createWheelSteps();
  notches = 0;
  for (let i = 0; i < 10; i += 1) if (small(67, 9000 + i * 60)) notches += 1;
  assert.ok(notches >= 2 && notches <= 4, String(notches));
  // A wheel turned slowly sends little at a time.
  const slow = createWheelSteps();
  notches = 0;
  for (let i = 0; i < 30; i += 1) if (slow(4, 9000 + i * 250)) notches += 1;
  assert.ok(notches >= 2, String(notches));
});

type Sent = { id: number; blob: Blob };
function fakeWorkers(answer: (sent: Sent, reply: (page: unknown) => void) => void) {
  const made: Array<{ stopped: boolean }> = [];
  return {
    made,
    start: () => {
      const worker = {
        stopped: false,
        onmessage: null as null | ((e: { data: unknown }) => void),
        onerror: null,
        terminate() {
          worker.stopped = true;
        },
        postMessage(sent: Sent) {
          answer(sent, (page) =>
            queueMicrotask(() => worker.onmessage?.({ data: { id: sent.id, page } })),
          );
        },
      };
      made.push(worker);
      return worker as unknown as Worker;
    },
  };
}
const PAGE = { boxes: [], width: 10, height: 20 };

test("the page on screen goes first, each page is looked at once, and gaps are tried again", async () => {
  const order: string[] = [];
  const names = new Map<Blob, string>();
  const workers = fakeWorkers(({ blob }, reply) => {
    order.push(names.get(blob)!);
    reply(PAGE);
  });
  const reader = new PanelReader(workers.start);
  const read = (name: string) => async () => {
    const blob = new Blob([name]);
    names.set(blob, name);
    return blob;
  };
  const all = [
    reader.find("1", read("1"), false),
    reader.find("2", read("2"), false),
    reader.find("3", read("3"), true),
    reader.find("2", read("again"), false),
  ];
  assert.deepEqual(await Promise.all(all), [PAGE, PAGE, PAGE, PAGE]);
  assert.deepEqual(order, ["1", "3", "2"]);
  assert.equal(reader.known("2"), PAGE);
  assert.equal(await reader.find("lost", async () => null, true), null);
  assert.equal(reader.known("lost"), undefined);
  assert.equal(await reader.find("lost", read("lost"), true), PAGE);
  assert.equal(workers.made.length, 1);
});

test("a page that is slow to come does not hold up the one on screen", async () => {
  const workers = fakeWorkers((_, reply) => reply(PAGE));
  const reader = new PanelReader(workers.start, 1_000);
  let come = (_: Blob) => {};
  const slow = reader.find("2", () => new Promise<Blob>((done) => (come = done)), false);
  assert.equal(await reader.find("3", async () => new Blob(["3"]), true), PAGE);
  come(new Blob(["2"]));
  assert.equal(await slow, PAGE);
});

test("a page that never answers is given up, and the next one gets a new worker", async () => {
  let deaf = true;
  const workers = fakeWorkers((_, reply) => {
    if (!deaf) reply(PAGE);
  });
  const reader = new PanelReader(workers.start, 5);
  const read = async () => new Blob(["x"]);
  assert.equal(await reader.find("1", read, true), null);
  assert.equal(workers.made[0].stopped, true);
  deaf = false;
  assert.equal(await reader.find("2", read, true), PAGE);
  // Pages that never load do not hold up the line either.
  assert.equal(await reader.find("3", () => new Promise(() => {}), true), null);
  assert.equal(await reader.find("4", read, true), PAGE);
});
