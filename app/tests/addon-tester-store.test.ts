import assert from "node:assert/strict";
import test, { beforeEach } from "node:test";
import "./helpers/picker-dom.tsx";
import {
  startTest,
  stopAll,
  stopTest,
  testAll,
  testResult,
  TESTS_KEY,
} from "../src/lib/addons-store/tester/store.ts";
import type { TestResult, TestTarget } from "../src/lib/addons-store/tester/model.ts";
import type { Probe } from "../src/lib/addons-store/tester/run.ts";
import { TestFailure } from "../src/lib/addons-store/tester/model.ts";
import { betterFirst } from "../src/lib/addons-store/tester/verdict.ts";
import { isOffline } from "../src/lib/offline-mode.ts";
import { isPortable } from "../src/lib/backup.ts";

const target = (name: string): TestTarget => ({
  key: `stremio|${name}:https://a.example/secret-key/${name}/manifest.json`,
  name,
  covers: ["video"],
});
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));
const probe = (ask: Probe["ask"], titles = 3): Probe => ({
  titles: Array.from({ length: titles }, (_, i) => ({ kind: "films", title: `T${i}` })),
  lanes: 1,
  here: () => true,
  ask,
});
const good = probe(async () => ({ count: 1, unit: "streams" }));
const tools = {
  connected: async () => true,
  offline: () => false,
  sites: () => [] as string[],
  probe: () => good,
};

beforeEach(() => localStorage.clear());

test("a result stays on this device, without the address of the add-on", async () => {
  assert.equal(await startTest(target("one"), tools), "done");
  assert.equal(testResult(target("one").key)?.verdict, "good");
  const text = localStorage.getItem(TESTS_KEY)!;
  assert.ok(!text.includes("secret-key") && !text.includes("example"));
  assert.equal(isPortable(TESTS_KEY), false);
});

test("stopped by hand, the result of last time is still there", async () => {
  await startTest(target("two"), tools);
  const before = testResult(target("two").key);
  const again = startTest(target("two"), {
    ...tools,
    probe: () => probe(() => new Promise(() => {})),
  });
  await pause(5);
  stopTest(target("two").key);
  assert.equal(await again, "stopped");
  assert.deepEqual(testResult(target("two").key), before);
});

test("the same add-on is never tested twice at once", async () => {
  let asked = 0;
  const slow = () =>
    probe(async () => {
      asked++;
      await pause(5);
      return { count: 1, unit: "streams" };
    }, 1);
  await Promise.all([
    startTest(target("three"), { ...tools, probe: slow }),
    startTest(target("three"), { ...tools, probe: slow }),
  ]);
  assert.equal(asked, 1);
});

test("forty add-ons go three at a time, and two of one site never together", async () => {
  let working = 0;
  let most = 0;
  const sites = new Map<string, number>();
  let clash = false;
  const siteOf = (one: TestTarget) => `site${Number(one.name) % 5}`;
  const targets = Array.from({ length: 40 }, (_, i) => target(String(i)));
  await testAll(targets, {
    ...tools,
    sites: (one) => [siteOf(one)],
    probe: (one) =>
      probe(async () => {
        const site = siteOf(one);
        working++;
        most = Math.max(most, working);
        sites.set(site, (sites.get(site) ?? 0) + 1);
        if (sites.get(site)! > 1) clash = true;
        await pause(1);
        working--;
        sites.set(site, sites.get(site)! - 1);
        return { count: 1, unit: "streams" };
      }),
  });
  assert.equal(most, 3);
  assert.equal(clash, false);
  assert.ok(targets.every((one) => testResult(one.key)?.verdict === "good"));
});

test("stop ends all of it and keeps what was finished", async () => {
  const targets = Array.from({ length: 9 }, (_, i) => target(`s${i}`));
  const all = testAll(targets, {
    ...tools,
    probe: (one) => (one.name < "s3" ? good : probe(() => new Promise(() => {}))),
  });
  await pause(20);
  stopAll();
  await all;
  assert.equal(targets.filter((one) => testResult(one.key)).length, 3);
});

test("without a connection the rest is not asked, and nobody gets a bad mark", async () => {
  let asked = 0;
  const targets = Array.from({ length: 12 }, (_, i) => target(`o${i}`));
  await testAll(targets, {
    ...tools,
    connected: async () => false,
    probe: () =>
      probe(async () => {
        asked++;
        throw new TestFailure("down");
      }),
  });
  assert.ok(asked <= 9, String(asked));
  assert.ok(targets.every((one) => !testResult(one.key)));
});

test("damaged results are thrown away, not shown", async () => {
  // Read once when first needed, so this goes through a fresh copy.
  localStorage.setItem(TESTS_KEY, '{"a":{"at":"x"},"b":null}');
  const fresh = (await import("../src/lib/addons-store/tester/store.ts?again" as string)) as {
    testResult: typeof testResult;
  };
  assert.equal(fresh.testResult("a"), undefined);
});

test("the best come first and untested ones last", async () => {
  const result = (verdict: string, ms: number) =>
    ({ verdict, titles: [{ found: verdict !== "none", ms }], at: 1, left: 0 }) as never;
  const list = [undefined, result("none", 1), result("good", 9), result("key", 1), result("good", 2)];
  const sorted = [...list].sort((a, b) => betterFirst(a, b));
  // Array.sort puts undefined last by itself, so the pairs are checked as well.
  assert.deepEqual(sorted, [list[4], list[2], list[3], list[1], undefined]);
  assert.ok(betterFirst(undefined, list[1]) > 0 && betterFirst(list[1], undefined) < 0);
});

test("a line that dropped just now is not held against the add-on", async () => {
  // The app looked while there was a line, and still counts on it.
  assert.equal(isOffline(), false);
  Object.defineProperty(navigator, "onLine", { value: false, configurable: true });
  try {
    const end = await startTest(
      { key: "stremio|dropped:https://dropped.example/manifest.json", name: "Dropped", covers: ["video"] } as never,
      {
        connected: async () => true,
        probe: () => ({
          titles: [{ title: "One", kind: "films" } as never],
          lanes: 1,
          here: () => true,
          ask: async () => ({ count: 0, unit: "streams", why: "down" }) as never,
        }),
      },
    );
    assert.equal(end, "offline");
  } finally {
    Object.defineProperty(navigator, "onLine", { value: true, configurable: true });
  }
});

test("a result with a damaged part is read without it, and one of the first version is tidied", async () => {
  // Written by the app itself, then damaged.
  await startTest(target("hurt"), tools);
  const names = Object.keys(JSON.parse(localStorage.getItem(TESTS_KEY)!) as object);
  const whole = JSON.parse(JSON.stringify(testResult(target("hurt").key))) as TestResult;
  let turn = 0;
  const read = async (damage: object) => {
    const damaged = names.map((name) => [name, { ...whole, ...damage }]);
    localStorage.setItem(TESTS_KEY, JSON.stringify(Object.fromEntries(damaged)));
    const fresh = (await import(
      `../src/lib/addons-store/tester/store.ts?damaged${++turn}` as string
    )) as { testResult: typeof testResult };
    return fresh.testResult(target("hurt").key);
  };
  assert.deepEqual(await read({}), whole);
  for (const catalog of [{}, null, 5, { lists: 1, counted: "x", titles: 2 }])
    assert.deepEqual(await read({ catalog }), whole, JSON.stringify(catalog));
  for (const langs of [5, {}, "en"]) assert.deepEqual(await read({ langs }), whole);
  assert.deepEqual((await read({ langs: ["en", { a: 1 }] }))!.langs, ["en"]);
  assert.deepEqual(await read({ why: "odd", stopped: 7 }), whole);
  const [one] = whole.titles;
  for (const bad of [{ kind: "odd" }, { count: null }, { unit: {} }, { found: "yes" }, { ms: "1" }])
    assert.equal(await read({ titles: [{ ...one, ...bad }] }), undefined, JSON.stringify(bad));
  assert.equal(await read({ verdict: "odd" }), undefined);
  assert.equal(await read({ at: null }), undefined);
  const long = await read({
    titles: [{ ...one, title: `Open https://a.example/secret-key/x ${"N".repeat(5000)}`, best: {} }],
  });
  assert.ok(long!.titles[0]!.title.length <= 80 && !long!.titles[0]!.title.includes("secret"));
  assert.equal(long!.titles[0]!.best, undefined);
});
