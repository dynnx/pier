import assert from "node:assert/strict";
import test from "node:test";
import "./_localstorage-stub.ts";

// Back after Play on AllDebrid leaves the account as it was, and Play again right after it plays
// (BUG 695). The account does what it was asked also when nobody waits for the answer any more.
(globalThis as unknown as { window: unknown }).window = Object.assign(globalThis, {
  location: new URL("https://pier.test/"),
});
const ANSWER_MS = 20;
const HASH = "08ada5a7a6183aae1e09d831df6748d566095a10";
const now = () => Math.floor(Date.now() / 1000);
type Torrent = { id: number; statusCode: number; downloaded: number; uploadDate: number };

/** `again` is what adding a torrent that is there gives back: that one, or another. */
function account(there: Torrent[], again: "the same" | "another" = "the same") {
  const held = new Map(there.map((one) => [one.id, one]));
  const at = { readyAfter: Infinity, asked: 0 };
  let next = 100;
  let last = there[0]?.id;
  globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
    init?.signal?.throwIfAborted();
    const url = new URL(String(input instanceof Request ? input.url : input));
    const form = new URLSearchParams(String(init?.body ?? ""));
    let data: unknown;
    if (url.pathname.endsWith("/magnet/upload")) {
      if (last === undefined || !held.has(last) || again === "another") {
        last = next++;
        held.set(last, { id: last, statusCode: 1, downloaded: 0, uploadDate: now() });
      }
      data = { magnets: [{ id: last, ready: held.get(last)!.statusCode === 4 }] };
    } else if (url.pathname.endsWith("/magnet/delete")) {
      // It takes the account a moment, and what is added until then is the one that goes.
      const id = Number(form.get("id"));
      setTimeout(() => held.delete(id), ANSWER_MS - 5);
      data = { message: "deleted" };
    } else if (url.pathname.endsWith("/magnet/status")) {
      const one = held.get(Number(url.searchParams.get("id")));
      // Only the one added last gets ready; one that was left stays unfinished.
      if (one && one.id === last && ++at.asked > at.readyAfter)
        Object.assign(one, {
          statusCode: 4,
          downloaded: 9,
          links: [{ link: "https://file.example/f", filename: "Film.mkv", size: 9 }],
        });
      data = one && { magnets: one };
    } else if (url.pathname.endsWith("/link/unlock"))
      data = { link: "https://file.example/f", filename: "Film.mkv", filesize: 9 };
    await new Promise<void>((done, stop) => {
      setTimeout(done, ANSWER_MS);
      init?.signal?.addEventListener("abort", () =>
        stop(new DOMException("stopped", "AbortError")),
      );
    });
    return new Response(
      JSON.stringify(
        data
          ? { status: "success", data }
          : { status: "error", error: { code: "MAGNET_INVALID_ID", message: "" } },
      ),
    );
  }) as typeof fetch;
  return { held, at };
}

const { createAllDebrid } = await import("../src/lib/debrid/alldebrid.ts");
const settle = () => new Promise((done) => setTimeout(done, ANSWER_MS * 8));
async function playAndLeave(after: number) {
  const stop = new AbortController();
  setTimeout(() => stop.abort(), after);
  const answer = await createAllDebrid("pretend").playableUrl(HASH, undefined, stop.signal);
  assert.equal(answer.ok, false);
}

test("Back at any moment takes away what this play added", async () => {
  for (const after of [5, 15, 25, 35, 60]) {
    const { held } = account([]);
    await playAndLeave(after);
    await settle();
    assert.deepEqual([...held.keys()], [], `Back after ${after} ms`);
  }
});

test("Back leaves a torrent that the person added before", async () => {
  for (const [what, one] of [
    ["not begun yet", { id: 7, statusCode: 0, downloaded: 0, uploadDate: now() - 3600 }],
    ["half there", { id: 7, statusCode: 1, downloaded: 5, uploadDate: now() - 3600 }],
    ["ready", { id: 7, statusCode: 4, downloaded: 9, uploadDate: now() - 3600 }],
  ] as const)
    for (const after of [5, 25, 60]) {
      const { held } = account([{ ...one }]);
      await playAndLeave(after);
      await settle();
      assert.deepEqual([...held.keys()], [7], `${what}, Back after ${after} ms`);
    }
});

test("Back and Play again at once: the second plays", async () => {
  for (const again of ["the same", "another"] as const)
    for (const after of [5, 25, 60]) {
      const { held, at } = account([], again);
      const first = playAndLeave(after);
      await new Promise((done) => setTimeout(done, after + 2));
      at.readyAfter = at.asked + 1;
      const answer = await createAllDebrid("pretend").playableUrl(
        HASH,
        undefined,
        new AbortController().signal,
      );
      await first;
      await settle();
      const what = `adding again gives ${again}, Back after ${after} ms`;
      assert.equal(answer.ok ? "plays" : answer.code, "plays", what);
      assert.equal(held.size, 1, what);
    }
});
