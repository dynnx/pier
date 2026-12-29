import assert from "node:assert/strict";
import test from "node:test";
import type { Meta } from "@/lib/cinemeta";

const saved = new Map<string, string>();
const storage = {
  getItem: (key: string) => saved.get(key) ?? null,
  setItem: (key: string, value: string) => void saved.set(key, value),
  removeItem: (key: string) => void saved.delete(key),
};
Object.assign(globalThis, {
  localStorage: storage,
  window: {
    localStorage: storage,
    location: { hostname: "pier.test", protocol: "https:" },
    addEventListener() {},
    dispatchEvent() {},
  },
});
let title: () => Response;
let row: () => Response;
globalThis.fetch = (async (input: RequestInfo | URL) => {
  const url = String(input instanceof Request ? input.url : input);
  return url.includes("/meta/") ? title() : row();
}) as typeof fetch;
const film = (id: string) => ({ id, type: "movie", name: "Film" }) as Meta;
const found =
  (id: string, genre = "Drama") =>
  () =>
    Response.json({ meta: { id, type: "movie", name: "Film", genre: [genre] } });
const others = () => Response.json({ metas: [{ id: "tt0000900", type: "movie", name: "Other" }] });

// BUG 485: one failed answer left the title page bare for half an hour.
test("a failed answer is asked again, a real no is kept", async () => {
  const { cinemetaDetails } = await import("@/lib/providers/cinemeta-details");
  row = others;
  for (const [id, failed] of [
    ["tt0000101", () => new Response("", { status: 503 })],
    [
      "tt0000102",
      () => {
        throw new TypeError("offline");
      },
    ],
  ] as const) {
    title = failed;
    assert.equal(await cinemetaDetails(film(id)), null);
    title = found(id);
    assert.ok(await cinemetaDetails(film(id)), id);
  }
  title = () => new Response("", { status: 404 });
  assert.equal(await cinemetaDetails(film("tt0000103")), null);
  title = found("tt0000103");
  assert.equal(await cinemetaDetails(film("tt0000103")), null);
});

test("a title without its row of others is looked up again", async () => {
  const { cinemetaDetails } = await import("@/lib/providers/cinemeta-details");
  // A genre the first test did not ask for, since its row is remembered.
  title = found("tt0000104", "Western");
  row = () => new Response("", { status: 503 });
  assert.ok(await cinemetaDetails(film("tt0000104")));
  title = () => new Response("", { status: 404 });
  assert.equal(await cinemetaDetails(film("tt0000104")), null, "the half page was not kept");
});
