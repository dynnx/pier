import "./_localstorage-stub.ts";
import assert from "node:assert/strict";
import test from "node:test";
import { acceptFriend, declineFriend } from "../src/lib/social/friends.ts";

test("an answer to a friend request is given up on when the server never replies", async (context) => {
  const waits: number[] = [];
  const stop = new AbortController();
  context.mock.method(AbortSignal, "timeout", (ms: number) => {
    waits.push(ms);
    return stop.signal;
  });
  context.mock.method(globalThis, "fetch", (_url: string, init?: RequestInit) => {
    return new Promise((_, reject) =>
      init?.signal?.addEventListener("abort", () => reject(new Error("timed out"))),
    );
  });
  const sent = [acceptFriend("a"), declineFriend("b")];
  const ended = Promise.allSettled(sent);
  await new Promise((done) => setImmediate(done));
  stop.abort();
  assert.deepEqual(
    (await ended).map((one) => one.status),
    ["rejected", "rejected"],
  );
  assert.deepEqual(waits, [20_000, 20_000]);
});
