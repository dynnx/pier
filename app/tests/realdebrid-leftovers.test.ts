import assert from "node:assert/strict";
import test from "node:test";
import "./_localstorage-stub.ts";

// A torrent Pier adds to look whether it is ready has to go again on every way out before it is.
(globalThis as unknown as { window: unknown }).window = Object.assign(globalThis, {
  location: new URL("https://pier.test/"),
});
type Step = { info?: number; select?: number; stop?: AbortController };
let step: Step = {};
let removed: string[] = [];
globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
  if (init?.signal?.aborted) throw new DOMException("stopped", "AbortError");
  const path = new URL(String(input instanceof Request ? input.url : input)).pathname;
  const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status });
  if (path.includes("/torrents/delete/")) {
    removed.push(path.split("/").at(-1)!);
    return new Response(null, { status: 204 });
  }
  if (path.endsWith("/addMagnet")) return json({ id: "new" }, 201);
  if (path.includes("/selectFiles/")) return json({}, step.select ?? 200);
  if (path.includes("/torrents/info/")) {
    step.stop?.abort();
    return json(
      {
        id: "new",
        status: "waiting_files_selection",
        files: [{ id: 1, path: "/Film.2020.mkv", bytes: 5e9, selected: 0 }],
        links: [],
      },
      step.info ?? 200,
    );
  }
  return json({});
}) as typeof fetch;

const { createRealDebrid } = await import("../src/lib/debrid/realdebrid.ts");
const play = async (now: Step) => {
  step = now;
  removed = [];
  const signal = now.stop?.signal ?? new AbortController().signal;
  const answer = await createRealDebrid("pretend").playableUrl(
    "08ada5a7a6183aae1e09d831df6748d566095a10",
    undefined,
    signal,
  );
  await new Promise((done) => setTimeout(done, 5));
  assert.equal(answer.ok, false);
  return removed;
};

test("Back while the file is looked for removes the torrent again", async () => {
  assert.deepEqual(await play({ stop: new AbortController() }), ["new"]);
});

test("a failed look or a failed choice of the file removes it too", async () => {
  assert.deepEqual(await play({ info: 503 }), ["new"]);
  assert.deepEqual(await play({ select: 503 }), ["new"]);
});
