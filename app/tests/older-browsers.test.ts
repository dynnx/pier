import assert from "node:assert/strict";
import test from "node:test";
import { fillOlderBrowser } from "../src/lib/older-browsers.ts";

/** A browser that has none of it. */
function old() {
  const browser = {
    Array: { prototype: {} },
    String: { prototype: {} },
    Object: {},
    AbortSignal: { prototype: {} },
  } as unknown as Parameters<typeof fillOlderBrowser>[0];
  fillOlderBrowser(browser);
  return browser;
}

test("a browser that has these functions keeps its own", () => {
  const own = [AbortSignal.any, AbortSignal.timeout, structuredClone, Array.prototype.at];
  fillOlderBrowser(globalThis);
  assert.deepEqual(
    [AbortSignal.any, AbortSignal.timeout, structuredClone, Array.prototype.at],
    own,
  );
});

test("lists count from the end like the real ones", () => {
  const { prototype } = old().Array as { prototype: Array<number> };
  for (const i of [0, 1, -1, -3, -4, 9, 1.7, Number.NaN])
    assert.equal(prototype.at.call([1, 2, 3], i), [1, 2, 3].at(i), String(i));
  const even = (n: number) => n % 2 === 0;
  assert.equal(prototype.findLast.call([2, 4, 5], even as never), 4);
  assert.equal(prototype.findLast.call([1, 3], even as never), undefined);
  assert.equal(prototype.findLastIndex.call([2, 4, 5], even as never), 1);
});

test("a copy shares nothing with what it was made from", () => {
  const copy = old().structuredClone!;
  const from: Record<string, unknown> = {
    list: [1, { a: undefined }],
    when: new Date(5),
    map: new Map([["k", { deep: 1 }]]),
    set: new Set([1]),
    bytes: new Uint8Array([1, 2]),
    nothing: null,
  };
  from.self = from;
  const to = copy(from);
  assert.deepEqual(to, from);
  assert.equal(to.self, to);
  for (const name of ["list", "when", "map", "set", "bytes"]) assert.notEqual(to[name], from[name]);
  assert.throws(() => copy({ f: () => 1 }), { name: "DataCloneError" });
});

test("a time limit and joined signals stop what waits on them", async () => {
  const { AbortSignal: Signal } = old();
  const limit = Signal.timeout(5);
  const mine = new AbortController();
  const joined = Signal.any([mine.signal, limit]);
  assert.equal(joined.aborted, false);
  await new Promise((done) => joined.addEventListener("abort", done));
  assert.equal(joined.reason.name, "TimeoutError");
  mine.abort("late");
  assert.equal(joined.reason.name, "TimeoutError");
  assert.equal(Signal.any([mine.signal]).aborted, true, "one that is over already counts");
  assert.equal(Signal.any([mine.signal]).reason, "late");
});

test("work that was stopped says so, and other work goes on", () => {
  const { throwIfAborted } = old().AbortSignal.prototype;
  const stop = new AbortController();
  assert.doesNotThrow(() => throwIfAborted.call(stop.signal));
  stop.abort(new Error("left the page"));
  assert.throws(() => throwIfAborted.call(stop.signal), { message: "left the page" });
  // These browsers have no reason on a signal either.
  assert.throws(() => throwIfAborted.call({ aborted: true } as AbortSignal), {
    name: "AbortError",
  });
});
