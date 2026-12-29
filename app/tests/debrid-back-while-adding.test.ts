import assert from "node:assert/strict";
import test from "node:test";
import "./_localstorage-stub.ts";

// Back at any moment after Play leaves nothing in the account (BUG 434). The account takes a while
// for each answer, and does what it was asked also when nobody waits for it any more.
(globalThis as unknown as { window: unknown }).window = Object.assign(globalThis, {
  location: new URL("https://pier.test/"),
});
const ANSWER_MS = 20;
const HASH = "08ada5a7a6183aae1e09d831df6748d566095a10";

/** `gives` is what adding gives back: a new torrent, or on Debrid-Link one that was there. */
function account(kind: "rd" | "dl", gives: string): Set<string> {
  const held = new Set(["mine"]);
  const row = (id: string) => ({ id, status: 4, downloadPercent: 3, files: [] });
  const wrap = (value: unknown) => (kind === "dl" ? { success: true, value } : value);
  globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
    init?.signal?.throwIfAborted();
    const url = new URL(String(input instanceof Request ? input.url : input));
    const path = url.pathname;
    let body: unknown = {};
    if (path.includes("/torrents/delete/")) held.delete(path.split("/").at(-1)!);
    else if (path.endsWith("/remove")) held.delete(path.split("/").at(-2)!);
    else if (path.endsWith("/addMagnet") || path.endsWith("/seedbox/add")) {
      held.add(gives);
      body = kind === "dl" ? wrap(row(gives)) : { id: gives };
    } else if (path.includes("/torrents/info/"))
      body = { id: gives, status: "magnet_conversion", files: [], links: [] };
    else if (path.includes("/seedbox/list")) {
      const one = url.searchParams.get("ids");
      body = wrap(one ? [row(one)] : [...held].map(row));
    }
    await new Promise<void>((done, stop) => {
      setTimeout(done, ANSWER_MS);
      init?.signal?.addEventListener("abort", () =>
        stop(new DOMException("stopped", "AbortError")),
      );
    });
    return new Response(JSON.stringify(body));
  }) as typeof fetch;
  return held;
}

const { createRealDebrid } = await import("../src/lib/debrid/realdebrid.ts");
const { createDebridLink } = await import("../src/lib/debrid/debridlink.ts");

for (const [kind, create] of [
  ["rd", createRealDebrid],
  ["dl", createDebridLink],
] as const)
  test(`${kind}: Back at any moment leaves the account as it was`, async () => {
    for (const gives of kind === "dl" ? ["new", "mine"] : ["new"])
      for (const at of [0, 5, 15, 30, 50, 70]) {
        const held = account(kind, gives);
        const stop = new AbortController();
        setTimeout(() => stop.abort(), at);
        const answer = await create("pretend").playableUrl(HASH, undefined, stop.signal);
        assert.equal(answer.ok, false);
        await new Promise((done) => setTimeout(done, ANSWER_MS * 5));
        assert.deepEqual([...held], ["mine"], `${gives}, Back after ${at} ms`);
      }
  });

// Debrid-Link gives the same torrent back when it is added twice, and says nothing about one that
// is gone. So the first play, which was left, must not take it from the second.
test("dl: Back and Play again at once: the second plays (BUG 627)", async () => {
  for (const [first, back] of [
    [30, 10],
    [80, 5],
    [80, 60],
    [10, 40],
  ]) {
    for (const second of ["plays", "is left too"]) {
      const held = new Set(["mine"]);
      let adds = 0;
      let asked = 0;
      globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
        const wait = (ms: number) =>
          new Promise<void>((done, stop) => {
            const left = () => stop(new DOMException("stopped", "AbortError"));
            if (init?.signal?.aborted) left();
            init?.signal?.addEventListener("abort", left);
            setTimeout(done, ms);
          });
        const url = new URL(String(input));
        const answer = (value: unknown) =>
          new Response(JSON.stringify({ success: true, value }), { status: value ? 200 : 404 });
        const row = (id: string) => ({
          id,
          status: asked > 5 ? 6 : 4,
          downloadPercent: asked > 5 ? 100 : 3,
          files: [{ id: "f", name: "Film.mkv", size: 9, downloadUrl: "https://file.example/f" }],
        });
        if (url.pathname.endsWith("/seedbox/add")) {
          await wait(1);
          held.add("new");
          await wait(adds++ === 0 ? first : 5);
          return answer(row("new"));
        }
        if (url.pathname.endsWith("/remove")) {
          await wait(5);
          held.delete(url.pathname.split("/").at(-2)!);
          return answer({});
        }
        const one = url.searchParams.get("ids");
        if (one) asked = second === "plays" ? asked + 3 : 0;
        const rows = one ? (held.has(one) ? [row(one)] : null) : [...held].map(row);
        // The question what was there is on its way before the adding.
        await wait(5);
        return answer(rows);
      }) as typeof fetch;

      const dl = createDebridLink("pretend");
      const one = new AbortController();
      setTimeout(() => one.abort(), back);
      const left = await dl.playableUrl(HASH, undefined, one.signal);
      assert.equal(left.ok, false);
      const two = new AbortController();
      if (second === "is left too") setTimeout(() => two.abort(), 100);
      const answer = await dl.playableUrl(HASH, undefined, two.signal);
      const what = `${first} ms to add, Back after ${back} ms, the second ${second}`;
      assert.equal(
        answer.ok ? "plays" : answer.code,
        second === "plays" ? second : "aborted",
        what,
      );
      await new Promise((done) => setTimeout(done, 200));
      assert.deepEqual([...held], second === "plays" ? ["mine", "new"] : ["mine"], what);
    }
  }
});
