// Trakt refuses the key, or asks for a pause, just as another person is picked. The first
// person's change must not be repeated with the next person's key.
import "./_localstorage-stub.ts";
import assert from "node:assert/strict";
import test from "node:test";
import type { TraktSession, TraktTarget } from "../src/lib/trakt/types.ts";

(globalThis as { window?: unknown }).window ??= globalThis;
const { setSession } = await import("../src/lib/trakt/session.ts");
const { traktRequest } = await import("../src/lib/trakt/client.ts");
const { addToWatchlist, removeFromWatchlist } = await import("../src/lib/trakt/watchlist.ts");
const { rateContent, removeRating } = await import("../src/lib/trakt/comments.ts");

const signIn = (key: string, username: string | null): TraktSession => ({
  accessToken: `${key}-1`,
  refreshToken: `${key}-r`,
  createdAt: Math.floor(Date.now() / 1000),
  expiresIn: 900_000,
  username,
});
const film = { kind: "movie", ids: { imdb: "tt1", tmdb: 1 } } as TraktTarget;

/** Answers the first request with `code` while `meanwhile` happens, and notes every key used. */
function trakt(code: number, meanwhile: () => void): string[] {
  const keys: string[] = [];
  globalThis.fetch = (async (url: unknown, init: RequestInit) => {
    if (String(url).includes("token")) {
      const { refresh_token } = JSON.parse(String(init.body));
      return Response.json({
        access_token: `${refresh_token}-new`,
        refresh_token: "next",
        created_at: Math.floor(Date.now() / 1000),
        expires_in: 900_000,
      });
    }
    keys.push((init.headers as Record<string, string>).Authorization);
    if (keys.length > 1) return Response.json({});
    meanwhile();
    return new Response("", { status: code, headers: { "retry-after": "1" } });
  }) as typeof fetch;
  return keys;
}

const changes: [string, () => Promise<unknown>][] = [
  ["watchlist add", () => addToWatchlist(film)],
  ["watchlist remove", () => removeFromWatchlist(film)],
  ["rating", () => rateContent(film, 9)],
  ["rating removed", () => removeRating(film)],
];
for (const code of [401, 429])
  for (const [name, change] of changes)
    test(`${name}, ${code}: not sent with the next person's key`, async () => {
      setSession(signIn("Ada", "Ada"));
      const keys = trakt(code, () => setSession(signIn("Ben", "Ben")));
      await change().catch(() => {});
      assert.deepEqual(keys, ["Bearer Ada-1"]);
    });

for (const username of ["Ada", null])
  test(`the same person's change is still repeated (${username ?? "no name"})`, async () => {
    setSession(signIn("Ada", username));
    let keys = trakt(401, () => {});
    await traktRequest("/sync/ratings", { method: "POST", body: {} });
    assert.deepEqual(keys, ["Bearer Ada-1", "Bearer Ada-r-new"]);
    keys = trakt(429, () => {});
    await traktRequest("/sync/ratings", { method: "POST", body: {} });
    assert.deepEqual(keys, ["Bearer Ada-r-new", "Bearer Ada-r-new"]);
  });

test("two people without a name are not taken for one", async () => {
  setSession(signIn("Ada", null));
  const keys = trakt(429, () => setSession(signIn("Ben", null)));
  await assert.rejects(traktRequest("/sync/ratings", { method: "POST", body: {} }));
  assert.deepEqual(keys, ["Bearer Ada-1"]);
});
