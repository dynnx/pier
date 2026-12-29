import assert from "node:assert/strict";
import test from "node:test";
import { SublingStorage } from "../src/lib/subling/storage";

const settle = async () => {
  for (let i = 0; i < 12; i++) await Promise.resolve();
};

function disk() {
  const state = { broken: false, text: '{"local":{"a":"1"},"sync":{}}', saves: 0 };
  const store = new SublingStorage(() => {}, {
    load: async () => {
      if (state.broken) throw new Error("disk");
      return state.text;
    },
    save: async (text) => {
      if (state.broken) throw new Error("disk full");
      state.saves++;
      state.text = text;
    },
  });
  return { state, store };
}

test("a store that could not be read is read again, and not written over before", async () => {
  const { state, store } = disk();
  state.broken = true;
  await assert.rejects(store.ready());
  state.broken = false;
  store.write("local", { b: "2" });
  await store.flush();
  assert.equal(state.saves, 0);
  await store.ready();
  assert.equal(store.read("local", null), '{"a":1}');
  store.write("local", { b: "2" });
  await store.flush();
  assert.deepEqual(JSON.parse(state.text).local, { a: "1", b: "2" });
});

test("a save that failed is tried again by itself", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  t.mock.method(console, "warn", () => {});
  const { state, store } = disk();
  await store.ready();
  state.broken = true;
  store.write("local", { a: "2" });
  t.mock.timers.tick(700);
  await settle();
  assert.equal(state.saves, 0);
  state.broken = false;
  t.mock.timers.tick(60_000);
  await settle();
  assert.equal(state.saves, 1);
  assert.equal(JSON.parse(state.text).local.a, "2");
  t.mock.timers.tick(120_000);
  await settle();
  assert.equal(state.saves, 1);
});

test("another profile's store waits until this one's words are saved", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  t.mock.method(console, "warn", () => {});
  const { state, store } = disk();
  await store.ready();
  state.broken = true;
  store.write("local", { a: "2" });
  await assert.rejects(store.reopen(), /disk full/);
  assert.equal(store.read("local", ["a"]), '{"a":2}');
  state.broken = false;
  await store.reopen();
  assert.equal(JSON.parse(state.text).local.a, "2");
});

test("a save on its way is waited for before another store opens", async () => {
  let finish = () => {};
  const store = new SublingStorage(() => {}, {
    load: async () => null,
    save: () => new Promise((_, refuse) => (finish = () => refuse(new Error("disk full")))),
  });
  await store.ready();
  store.write("local", { a: "1" });
  const saving = store.flush();
  const opening = store.reopen();
  await settle();
  finish();
  await saving;
  await settle();
  finish();
  await assert.rejects(opening, /disk full/);
  // Stops the retry timer.
  const stop = store.flush();
  store.reopen = async () => {};
  finish();
  await stop;
  clearTimeout((store as unknown as { timer: number }).timer);
});
