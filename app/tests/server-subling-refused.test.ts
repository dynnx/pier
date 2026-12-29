import assert from "node:assert/strict";
import { mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { ServerSublingStorage, type SublingCalls } from "../src/lib/server/subling-storage";

const items = new Map<string, string>();
Object.defineProperty(globalThis, "localStorage", {
  configurable: true,
  value: {
    getItem: (k: string) => items.get(k) ?? null,
    setItem: (k: string, v: string) => void items.set(k, v),
    removeItem: (k: string) => void items.delete(k),
  },
});
const choose = (id: string) => items.set("harbor.profiles.v1", JSON.stringify({ activeId: id }));
const TOO_BIG = JSON.stringify("x".repeat(12 * 1024 * 1024 + 1));

/** The page with the real server code behind it, and a disk that can refuse. */
async function rig(t: TestContext) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const data = await mkdtemp(join(tmpdir(), "pier-refused-"));
  t.after(() => rm(data, { recursive: true, force: true }));
  const code = "../../server/src/subling.js";
  const { openSubling } = await import(code);
  const quiet = { log() {}, warn() {}, error() {} };
  const server = await openSubling(data, { log: quiet });
  const folder = join(data, "subling", "store");
  const state = { sends: 0, line: null as string | null, slow: null as Promise<void> | null };
  const calls: SublingCalls = {
    load: async (profile, since) => server.load({ profile, since }),
    save: async (profile, since, changes) => {
      state.sends += 1;
      await state.slow;
      return JSON.parse(JSON.stringify(await server.save({ profile, page: "p", since, changes })));
    },
  };
  choose("a");
  const page = new ServerSublingStorage(() => {}, calls, { all: async () => new Map(), put: () => {} });
  page.onTrouble = (text) => (state.line = text);
  await page.ready();
  return {
    state,
    page,
    open: async (id: string) => {
      choose(id);
      await page.profileChanged();
      await page.ready();
    },
    here: (key: string) => JSON.parse(page.read("local", [key]))[key],
    /** What a restarted server reads from the disk. */
    saved: async (profile: string, key: string) => {
      const again = await openSubling(data, { log: quiet });
      const texts: { text: string }[] = again.load({ profile, since: 0 }).groups;
      return Object.assign({}, ...texts.map(({ text }) => JSON.parse(text)))[key];
    },
    refuse: async () => {
      await rename(folder, `${folder}.away`);
      await writeFile(folder, "");
    },
    room: async () => {
      await rm(folder);
      await rename(`${folder}.away`, folder);
    },
    pass: async (ms: number) => {
      for (let at = 0; at < ms; at += 5000) {
        t.mock.timers.tick(5000);
        for (let i = 0; i < 40; i += 1) await new Promise((done) => setImmediate(done));
      }
    },
  };
}

test("back at a profile, its unsaved word is there, and a newer one is not written over", async (t) => {
  const r = await rig(t);
  await r.refuse();
  r.page.write("local", { "w:fr": '{"chat":1}' });
  await r.open("b");
  assert.equal(r.here("w:fr"), undefined);
  await r.room();
  await r.open("a");
  assert.deepEqual(r.here("w:fr"), { chat: 1 });
  r.page.write("local", { "w:fr": '{"chat":2}' });
  await r.page.flush();
  await r.pass(200_000);
  assert.deepEqual(await r.saved("a", "w:fr"), { chat: 2 });
  assert.deepEqual(r.here("w:fr"), { chat: 2 });
  assert.equal(r.state.line, null);
});

test("a value that is too big holds back no other profile, nor the notice there", async (t) => {
  const r = await rig(t);
  r.page.write("local", { note: TOO_BIG });
  await r.open("b");
  assert.equal(r.state.line, null);
  await r.refuse();
  r.page.write("local", { "w:de": '{"hund":1}' });
  await r.open("c");
  assert.equal(r.state.line, "Not saved: The server could not save this.");
  await r.room();
  await r.pass(200_000);
  assert.deepEqual(await r.saved("b", "w:de"), { hund: 1 });
  assert.equal(r.state.line, null);
  await r.open("a");
  assert.equal(r.here("note").length, TOO_BIG.length - 2);
  assert.equal(r.state.line, "Not saved: That is too big to save.");
});

test("while one value is too big the others go on, and it is sent only once", async (t) => {
  const r = await rig(t);
  r.page.write("local", { cards: '["a","b"]' });
  await r.page.flush();
  r.page.write("local", { note: TOO_BIG, cards: '["a","b","c"]' });
  await r.page.flush();
  assert.deepEqual(await r.saved("a", "cards"), ["a", "b", "c"]);
  assert.equal(r.state.line, "Not saved: That is too big to save.");
  r.page.write("local", { cards: '["a","b"]' });
  await r.page.flush();
  const { sends } = r.state;
  await r.pass(600_000);
  assert.equal(r.state.sends, sends);
  assert.deepEqual(await r.saved("a", "cards"), ["a", "b"]);
  assert.deepEqual(r.here("cards"), ["a", "b"]);
  r.page.write("local", { note: '"short"' });
  await r.page.flush();
  assert.equal(await r.saved("a", "note"), "short");
  assert.equal(r.state.line, null);
});

for (const what of ["the next try", "a word written meanwhile"])
  test(`${what} during the last save before another profile opens loses nothing`, async (t) => {
    const r = await rig(t);
    await r.refuse();
    r.page.write("local", { "w:fr": '{"chat":1}' });
    await r.open("b");
    r.page.write("local", { "w:de": '{"hund":1}' });
    let finish = () => {};
    r.state.slow = new Promise((done) => (finish = done));
    const opening = r.open("c");
    if (what !== "the next try") r.page.write("local", { "w:es": '{"pan":1}' });
    await r.pass(what === "the next try" ? 65_000 : 5000);
    finish();
    r.state.slow = null;
    await opening;
    await r.room();
    await r.pass(400_000);
    assert.deepEqual(await r.saved("a", "w:fr"), { chat: 1 });
    assert.deepEqual(await r.saved("b", "w:de"), { hund: 1 });
    if (what !== "the next try") assert.deepEqual(await r.saved("b", "w:es"), { pan: 1 });
    assert.equal(r.state.line, null);
  });
