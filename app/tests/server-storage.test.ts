import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { asLocalStorage, ServerStorage } from "../src/lib/server/storage.ts";

type Write = { name: string; value: string | null; base: number };

const memory = () => {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
    key: (i: number) => [...map.keys()][i] ?? null,
    get length() {
      return map.size;
    },
  } as unknown as Storage;
};

/** The server's own rule: a write from another revision is refused and gets what is here. */
function server(t: TestContext, items: Record<string, [number, string | null]>) {
  const real = globalThis.fetch;
  const { window } = globalThis;
  Object.assign(globalThis, { window: globalThis });
  const calls: Write[][] = [];
  let rev = Math.max(0, ...Object.values(items).map(([r]) => r));
  globalThis.fetch = (async (_url: string, init: RequestInit) => {
    const { writes } = JSON.parse(String(init.body)) as { writes: Write[] };
    calls.push(writes);
    const results = writes.map(({ name, value, base }) => {
      const [at, now] = items[name] ?? [0, null];
      if (at !== base && items[name] && now !== value) return { ok: false, rev: at, value: now };
      items[name] = [(rev += 1), value];
      return { ok: true, rev };
    });
    return new Response(JSON.stringify({ results }), {
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
  t.after(() => Object.assign(globalThis, { window, fetch: real }));
  return { calls, items };
}

test("a change is saved after the server went back to an older copy", async (t) => {
  const s = server(t, { "harbor.x": [4, '{"a":1,"b":1}'] });
  const store = new ServerStorage(memory(), "p");
  store.fill(9, { "harbor.x": [9, '{"a":2,"b":1}'] });
  store.set("harbor.x", '{"a":2,"b":5}');
  await store.save();
  await store.save();
  assert.equal(s.calls.length, 2, "one refused, one joined");
  assert.equal(s.calls[1][0].base, 4);
  assert.equal(JSON.parse(s.items["harbor.x"][1] ?? "").b, 5);
  await store.save();
  assert.equal(s.calls.length, 2, "nothing is left to send");
});

test("an older change that arrives late is still ignored", () => {
  const store = new ServerStorage(memory(), "p");
  store.fill(9, { "harbor.x": [9, "new"] });
  store.remote({ name: "harbor.x", rev: 8, value: "old" });
  assert.equal(store.get("harbor.x"), "new");
});

test("reading everything again takes the server's word, also from an older copy", async (t) => {
  const s = server(t, { "harbor.x": [3, "older"], "harbor.y": [2, "y"] });
  const store = new ServerStorage(memory(), "p");
  store.fill(9, { "harbor.x": [9, "newer"], "harbor.y": [2, "y"], "harbor.z": [8, "z"] });
  store.set("harbor.y", "mine");
  store.refill(3, { "harbor.x": [3, "older"], "harbor.y": [2, "y"] }, true);
  assert.equal(store.get("harbor.x"), "older");
  assert.equal(store.get("harbor.z"), null);
  assert.equal(store.get("harbor.y"), "mine", "what was not sent yet stays");
  assert.equal(store.rev, 3);
  await store.save();
  assert.equal(s.items["harbor.y"][1], "mine");
});

test("a change that was missed in between is noticed", () => {
  const store = new ServerStorage(memory(), "p");
  store.fill(4, {});
  store.remote({ name: "harbor.a", rev: 5, value: "a" });
  assert.equal(store.upToDate(5), true);
  store.remote({ name: "harbor.c", rev: 7, value: "c" });
  assert.equal(store.upToDate(7), false, "6 never came");
  store.remote({ name: "harbor.b", rev: 6, value: "b" });
  assert.equal(store.upToDate(7), true, "it came late");
  assert.equal(store.upToDate(3), false, "the server went back");
});

test("what the server refused stays, joins with newer changes and is sent again", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const s = server(t, { "harbor.x": [1, '{"a":1,"b":1}'] });
  const works = globalThis.fetch;
  let full = true;
  let asked = 0;
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    asked += 1;
    if (!full) return works(url, init);
    const { writes } = JSON.parse(String(init.body)) as { writes: Write[] };
    return new Response(JSON.stringify({ results: writes.map(() => ({ error: "Full." })) }));
  }) as typeof fetch;
  const store = new ServerStorage(memory(), "p");
  store.fill(1, { "harbor.x": [1, '{"a":1,"b":1}'] });
  store.set("harbor.x", '{"a":1,"b":2}');
  await store.save();
  // Another browser changed the other part meanwhile.
  s.items["harbor.x"] = [2, '{"a":9,"b":1}'];
  store.remote({ name: "harbor.x", rev: 2, value: '{"a":9,"b":1}' });
  assert.deepEqual(JSON.parse(store.get("harbor.x") ?? ""), { a: 9, b: 2 });
  await store.save();
  assert.equal(asked, 1, "not over and over");
  full = false;
  t.mock.timers.tick(60_000);
  t.mock.timers.tick(1);
  await store.save();
  assert.deepEqual(JSON.parse(s.items["harbor.x"][1] ?? ""), { a: 9, b: 2 });
});

test("a change made while the sign-in had ended is there after signing in again", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] }); // The page that lost its sign-in is gone.
  const tab = memory();
  const s = server(t, { "harbor.x": [4, '{"a":1,"b":1}'], "harbor.secrets.v1": [5, "{}"] });
  const fill = () => {
    const store = new ServerStorage(memory(), "p");
    store.fill(5, structuredClone(s.items) as never);
    return store;
  };
  const before = fill();
  before.set("harbor.x", '{"a":2,"b":1}');
  before.set("harbor.secrets.v1", '{"key":"made-up-key"}');
  before.keepUnsent(tab);
  assert.ok(!JSON.stringify(tab.getItem("harbor.server.unsent")).includes("made-up-key"));
  s.items["harbor.x"] = [6, '{"a":1,"b":7}'];
  const after = fill();
  after.takeUnsent(tab);
  assert.equal(after.get("harbor.x"), '{"a":2,"b":7}');
  await after.save();
  assert.equal(s.items["harbor.x"][1], '{"a":2,"b":7}');
  assert.equal(tab.length, 0);
  fill().keepUnsent(tab);
  assert.equal(tab.length, 0, "nothing was waiting");
});

test("what was missed is read again until the server answers", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const store = new ServerStorage(memory(), "p");
  store.fill(1, { "harbor.x": [1, "old"] });
  let asked = 0;
  const done = store.catchUp(2, async () => {
    asked += 1;
    if (asked < 3) throw new Error("no answer");
    return { rev: 2, items: { "harbor.x": [2, "new"] } };
  });
  for (let i = 0; i < 4; i += 1) {
    await new Promise((next) => setImmediate(next));
    t.mock.timers.tick(5000);
  }
  await done;
  assert.equal(asked, 3);
  assert.equal(store.get("harbor.x"), "new");
});

test("a save that hangs on a dead line does not hold back the next one", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const s = server(t, {});
  const answers = globalThis.fetch;
  let hanging = 0;
  const hang = () => {
    globalThis.fetch = ((_url: string, init: RequestInit) =>
      new Promise((_done, fail) => {
        hanging += 1;
        init.signal?.addEventListener("abort", () => fail(new Error("stopped")));
      })) as typeof fetch;
  };
  const settle = () => new Promise((next) => setImmediate(next));
  const store = new ServerStorage(memory(), "p");

  hang();
  store.set("harbor.a", "1");
  void store.save();
  await settle();
  globalThis.fetch = answers;
  store.set("harbor.b", "2");
  await store.catchUp(0, async () => ({ rev: 0, items: {} }));
  await settle();
  t.mock.timers.tick(5000);
  await settle();
  assert.equal(s.items["harbor.a"]?.[1], "1", "sent again once the line is back");
  assert.equal(s.items["harbor.b"]?.[1], "2");

  hang();
  store.set("harbor.a", "3");
  void store.save();
  await settle();
  globalThis.fetch = answers;
  t.mock.timers.tick(130_000);
  await settle();
  t.mock.timers.tick(5000);
  await settle();
  assert.equal(hanging, 2);
  assert.equal(s.items["harbor.a"]?.[1], "3", "or by itself after a while");
});

test("the line about a full disk stays until everything is saved", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const s = server(t, {});
  const answer = globalThis.fetch;
  let full = true;
  let down = false;
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    if (down) throw new TypeError("offline");
    const { writes } = JSON.parse(String(init.body)) as { writes: Write[] };
    const fits = writes.filter(({ name }) => !full || name !== "harbor.big");
    const saved = await answer(url, { ...init, body: JSON.stringify({ writes: fits }) });
    const { results } = (await saved.json()) as { results: unknown[] };
    const all = writes.map((write) =>
      fits.includes(write) ? results.shift() : { error: "the disk is full" },
    );
    return new Response(JSON.stringify({ results: all }), {
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
  const store = new ServerStorage(memory(), "p");
  let line: string | null = null;
  store.onTrouble = (text) => (line = text);
  const NOT_SAVED = "Not saved: the disk is full";

  store.set("harbor.big", "1");
  await store.save();
  assert.equal(line, NOT_SAVED);
  store.set("harbor.small", "1");
  await store.save();
  assert.equal(s.items["harbor.small"][1], "1");
  assert.equal(line, NOT_SAVED, "another change that was saved says nothing about this one");

  down = true;
  store.set("harbor.small", "2");
  await store.save();
  await store.save();
  assert.match(line ?? "", /can't be reached/);
  down = false;
  await store.save();
  assert.equal(line, NOT_SAVED, "and it is back after the connection was gone");

  full = false;
  store.set("harbor.big", "2");
  await store.save();
  assert.equal(s.items["harbor.big"][1], "2");
  assert.equal(line, null);
});

test("a name each browser keeps for itself is listed once, also when the server has it too", () => {
  const real = Object.getOwnPropertyDescriptor(globalThis, "Storage");
  Object.defineProperty(globalThis, "Storage", { value: class {}, configurable: true, writable: true });
  try {
    const own = memory();
    own.setItem("harbor.tvlink.identity.v1", "this browser");
    const store = new ServerStorage(own, "p");
    store.fill(3, {
      "harbor.tvlink.identity.v1": [1, "another browser"],
      "harbor.together.clientId": [2, "another browser"],
      "harbor.x": [3, "1"],
    });
    const local = asLocalStorage(store);
    // A browser throws here when a name comes twice, and Pier reads this list while it starts.
    assert.deepEqual(Object.keys(local).sort(), ["harbor.tvlink.identity.v1", "harbor.x"]);
    assert.equal(local.length, 2);
    assert.equal(local.getItem("harbor.tvlink.identity.v1"), "this browser");
  } finally {
    if (real) Object.defineProperty(globalThis, "Storage", real);
    else delete (globalThis as { Storage?: unknown }).Storage;
  }
});
