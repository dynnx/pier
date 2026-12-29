import assert from "node:assert/strict";
import test from "node:test";
import "./_localstorage-stub.ts";

type Row = { id: string; status?: number; downloadPercent?: number };
const box = {
  rows: [] as Row[],
  /** What adding gives back, as a new row or one that is there. */
  added: { id: "new", status: 100 } as Row,
  listFails: false,
  pollFails: false,
  onPoll: (): void => {},
  removed: [] as string[],
};
(globalThis as unknown as { window: unknown }).window = Object.assign(globalThis, {
  location: new URL("https://pier.test/"),
});
globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
  if (init?.signal?.aborted) throw new DOMException("stopped", "AbortError");
  const url = new URL(String(input instanceof Request ? input.url : input));
  const json = (value: unknown, status = 200) =>
    new Response(JSON.stringify({ success: status === 200, value }), { status });
  if (url.pathname.endsWith("/remove")) {
    box.removed.push(url.pathname.split("/").at(-2)!);
    return json([]);
  }
  if (url.pathname.endsWith("/seedbox/add")) {
    if (!box.rows.some((row) => row.id === box.added.id)) box.rows.unshift(box.added);
    return json(box.added);
  }
  if (url.searchParams.has("ids")) {
    box.onPoll();
    if (box.pollFails) return json(null, 503);
    return json(box.rows.filter((row) => row.id === url.searchParams.get("ids")));
  }
  const page = Number(url.searchParams.get("page"));
  return box.listFails ? json(null, 500) : json(box.rows.slice(page * 50, page * 50 + 50));
}) as typeof fetch;

const { createDebridLink } = await import("../src/lib/debrid/debridlink.ts");
const HASH = "08ada5a7a6183aae1e09d831df6748d566095a10";
const play = async (rows: Row[], added: Row, more: Partial<typeof box> = {}) => {
  const stop = new AbortController();
  Object.assign(box, {
    rows,
    added,
    listFails: false,
    pollFails: false,
    onPoll: () => {},
    removed: [],
    ...more,
  });
  const answer = await createDebridLink("pretend").playableUrl(HASH, undefined, stop.signal);
  return { answer, removed: box.removed };
};
const stopping = async (rows: Row[], added: Row) => {
  const stop = new AbortController();
  Object.assign(box, {
    rows,
    added,
    listFails: false,
    pollFails: false,
    onPoll: () => stop.abort(),
    removed: [],
  });
  await createDebridLink("pretend").playableUrl(HASH, undefined, stop.signal);
  return box.removed;
};
const failed = (id: string): Row => ({ id, status: 100 });
const slow = (id: string): Row => ({ id, status: 4, downloadPercent: 3 });

test("a torrent the person already had stays when it can't be played", async () => {
  const { answer, removed } = await play([failed("mine")], failed("mine"));
  assert.equal(answer.ok ? "" : answer.code, "error");
  assert.deepEqual(removed, []);
  const many = Array.from({ length: 60 }, (_, n) => slow(`other${n}`));
  assert.deepEqual((await play([...many, failed("mine")], failed("mine"))).removed, []);
});

test("closing the video while it waits leaves the person's own torrent alone", async () => {
  assert.deepEqual(await stopping([slow("mine")], slow("mine")), []);
});

test("what this app added is cleared away again, also after closing", async () => {
  assert.deepEqual((await play([slow("mine")], failed("new"))).removed, ["new"]);
  assert.deepEqual(await stopping([slow("mine")], slow("new")), ["new"]);
});

test("when it can't be told whose it is, it stays", async () => {
  const { removed } = await play([failed("mine")], failed("mine"), { listFails: true });
  assert.deepEqual(removed, []);
});

test("a connection that drops while it waits does not leave the torrent behind", async () => {
  const poll = async (added: Row) => {
    const { removed } = await play([slow("mine")], added, { pollFails: true });
    await new Promise((done) => setTimeout(done, 5));
    return removed;
  };
  assert.deepEqual(await poll(slow("new")), ["new"]);
  assert.deepEqual(await poll(slow("mine")), []);
});
