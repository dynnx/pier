import assert from "node:assert/strict";
import test from "node:test";
import { act, mount, twoPeople, wait } from "./helpers/two-people.tsx";

const { useState } = await import("react");
const { AuthProvider } = await import("../src/lib/auth.tsx");
const { useBpDetail } = await import("../src/views/big-picture/use-bp-detail.ts");

test("a title only TMDB knows stays the same thing from one drawing to the next", async () => {
  twoPeople("Pier", { tmdbKey: "key" });
  const elsewhere = globalThis.fetch;
  globalThis.fetch = window.fetch = (async (input: unknown) =>
    /\/movie\/5$/.test(new URL(String(input)).pathname)
      ? Response.json({ id: 5, title: "A film", genres: [], release_date: "2001-01-01" })
      : new Response("", { status: 404 })) as typeof fetch;
  let shown: ReturnType<typeof useBpDetail>;
  let again: (n: number) => void;
  function Film() {
    again = useState(0)[1];
    shown = useBpDetail("movie:tmdb:movie:5");
    return null;
  }
  const close = await mount(
    <AuthProvider>
      <Film />
    </AuthProvider>,
  );
  try {
    await act(wait);
    const { meta, detail } = shown!;
    assert.equal(meta?.name, "A film");
    await act(async () => again(1));
    // The page looks for a trailer each time these change, and draws itself again with the answer.
    assert.ok(shown!.meta === meta, "the same title");
    assert.ok(shown!.detail === detail, "the same details");
  } finally {
    await close();
    globalThis.fetch = window.fetch = elsewhere;
  }
});
