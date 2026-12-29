import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";

const HOUR = 60 * 60_000;
const at = (day: number, hour = 12) => new Date(2026, 11, day, hour).getTime();
const episode = (n: number, airDate: string) => ({ season: 1, episode: n, airDate });

/** The real reminder check with a fake list of episodes, clock and saved reminder. */
function harness(entry: Record<string, unknown> = {}) {
  let list: ReturnType<typeof episode>[] = [];
  let now = at(1);
  const told: string[] = [];
  const saved: any = {
    id: "tt1234567",
    name: "Tideline",
    type: "series",
    episodes: true,
    seasons: true,
    createdAt: at(1, 0),
    lastNotifiedAt: at(1, 0),
    ...entry,
  };
  class Clock extends Date {
    static now() {
      return now;
    }
  }
  const load = (path: string, mocks: Record<string, unknown>, extra = "") => {
    const code = ts.transpileModule(
      readFileSync(new URL(`../src/lib/${path}`, import.meta.url), "utf8") + extra,
      {
        compilerOptions: {
          module: ts.ModuleKind.CommonJS,
          target: ts.ScriptTarget.ES2022,
          jsx: ts.JsxEmit.ReactJSX,
        },
      },
    ).outputText;
    const module = { exports: {} as any };
    new Function("require", "module", "exports", "Date", code)(
      (id: string) =>
        id === "@/lib/reminders-due" || id === "@/lib/dates"
          ? load(id.replace("@/lib/", "") + ".ts", {})
          : (mocks[id] ?? {}),
      module,
      module.exports,
      Clock,
    );
    return module.exports;
  };
  const runner = load(
    "reminders-runner.tsx",
    {
      "@/components/lists/list-toast": { emitListToast() {} },
      "@/lib/child-open": { childIsOpen: () => false },
      "@/lib/series-episodes": { fetchEpisodeList: async () => list },
      "@/lib/reminders": {
        listReminders: () => [saved],
        fireReminderNotification: (_: unknown, __: string, body: string) => told.push(body),
        markReminderUnseen() {},
        setReminderSeen: (_: string, seenKeys: string[], lastNotifiedAt: number) =>
          Object.assign(saved, { seenKeys: seenKeys.slice(-800), lastNotifiedAt }),
      },
    },
    "\nexport { checkAll };",
  );
  const words = (text: string, values: Record<string, unknown>) =>
    text.replace(/\{(\w+)\}/g, (_, name) => String(values[name]));
  return {
    told,
    check: async (when: number, episodes: typeof list) => {
      now = when;
      list = episodes;
      await runner.checkAll("", words);
    },
  };
}

test("episodes that came out while Pier was closed for days are still told", async () => {
  const app = harness();
  const first = episode(1, "2026-11-20");
  await app.check(at(1), [first]);
  await app.check(at(9), [first, episode(2, "2026-12-03"), episode(3, "2026-12-06")]);
  assert.deepEqual(app.told, ["2 new episodes are out"]);
  await app.check(at(9, 18), [first, episode(2, "2026-12-03"), episode(3, "2026-12-06")]);
  assert.equal(app.told.length, 1);
});

test("after a month away only the last two weeks are news", async () => {
  const app = harness({ createdAt: at(1, 0) - 40 * 24 * HOUR });
  await app.check(at(1) - 38 * 24 * HOUR, [episode(1, "2026-10-01")]);
  await app.check(at(9), [
    episode(1, "2026-10-01"),
    episode(2, "2026-11-10"),
    episode(3, "2026-12-08"),
  ]);
  assert.deepEqual(app.told, ["S1 E3 is out now"]);
});

test("an episode is not out the evening before its day", async () => {
  const app = harness();
  const list = [episode(1, "2026-11-20"), episode(2, "2026-12-05")];
  await app.check(at(1), list);
  await app.check(at(4, 23), list);
  assert.deepEqual(app.told, []);
  await app.check(at(5, 9), list);
  assert.deepEqual(app.told, ["S1 E2 is out now"]);
});

test("a show with over 800 episodes does not tell the same one again", async () => {
  const app = harness();
  const old = Array.from({ length: 1100 }, (_, i) => episode(i + 1, "2026-01-01"));
  await app.check(at(1), old);
  const list = [...old, episode(1101, "2026-12-02")];
  // Pier looks every six hours. The list of told episodes holds 800, and the new one fell out of it.
  for (let hour = 0; hour <= 72; hour += 6) await app.check(at(1, 18 + hour), list);
  assert.deepEqual(app.told, ["S1 E1101 is out now"]);
});

test("nothing is missed after a clock that was fast", async () => {
  for (const wrong of [
    { lastNotifiedAt: at(16) },
    { lastNotifiedAt: at(16), createdAt: at(15) },
    { lastNotifiedAt: undefined },
  ]) {
    const app = harness({ seenKeys: ["1x1"], ...wrong });
    const list = [episode(1, "2026-11-20"), episode(2, "2026-12-08"), episode(3, "2026-12-12")];
    await app.check(at(9), list);
    assert.deepEqual(app.told, ["S1 E2 is out now"]);
    await app.check(at(9, 18), list);
    assert.equal(app.told.length, 1);
    await app.check(at(12), list);
    assert.equal(app.told.length, 2);
  }
});
