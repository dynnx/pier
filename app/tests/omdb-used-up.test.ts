import assert from "node:assert/strict";
import test, { mock } from "node:test";

const saved = new Map<string, string>();
const storage = {
  getItem: (key: string) => saved.get(key) ?? null,
  setItem: (key: string, value: string) => void saved.set(key, value),
  removeItem: (key: string) => void saved.delete(key),
};
Object.assign(globalThis, {
  localStorage: storage,
  window: { setTimeout: () => 0, localStorage: storage, addEventListener() {} },
});
let answer = () => Response.json({}, { status: 500 });
let asked = 0;
globalThis.fetch = (async () => {
  asked++;
  return answer();
}) as typeof fetch;

// BUG 484: a used up day was kept as a wrong key, and stayed so after midnight.
test("a used up day is over the next day, and a refused key gets a new try", async () => {
  mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-01T20:00:00Z") });
  const omdb = await import("@/lib/providers/omdb");
  answer = () =>
    Response.json({ Response: "False", Error: "Request limit reached!" }, { status: 401 });
  await omdb.omdbScores("key", "tt0000001");
  assert.equal(omdb.omdbBudget().exhausted, true);
  assert.equal(omdb.omdbBudget().keyInvalid, false);
  await omdb.omdbScores("key", "tt0000002");
  assert.equal(asked, 1, "nothing is asked while the day is used up");

  mock.timers.setTime(Date.parse("2026-12-02T08:00:00Z"));
  answer = () => Response.json({ Response: "False", Error: "Invalid API key!" }, { status: 401 });
  await omdb.omdbScores("key", "tt0000003");
  assert.equal(asked, 2);
  assert.equal(omdb.omdbBudget().keyInvalid, true);

  mock.timers.setTime(Date.parse("2026-12-03T08:00:00Z"));
  answer = () => Response.json({ Response: "True", imdbRating: "7.1", Ratings: [] });
  assert.equal((await omdb.omdbScores("key", "tt0000004"))?.imdbRating, "7.1");
  assert.equal(omdb.omdbBudget().keyInvalid, false);
  mock.timers.reset();
});
