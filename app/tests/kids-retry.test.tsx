import assert from "node:assert/strict";
import test from "node:test";
import * as React from "react";
import { act, renderElement } from "./helpers/picker-dom.tsx";

// BUG 449: the Kids page stayed empty after a failed start, and a row whose next page failed ended.
let down: (path: URL) => boolean = () => true;
let asked: string[] = [];
let busy = false;
let slow = false;
globalThis.fetch = (async (input: RequestInfo | URL) => {
  const url = new URL(String(input instanceof Request ? input.url : input));
  const page = Number(url.searchParams.get("page") ?? 1);
  const genres = url.searchParams.get("with_genres");
  const cap = url.searchParams.get("certification.lte") ?? "Film";
  asked.push(`${genres} ${page}`);
  if (down(url)) throw new TypeError("no internet");
  if (slow) await new Promise((done) => setTimeout(done, 100));
  const kind = url.pathname.includes("/tv") ? 5 : 1;
  const start = (kind * 100 + Number(genres?.split(",")[0]) + page) * 1000;
  if (!url.hostname.includes("themoviedb")) {
    if (busy) return new Response("", { status: 503 });
    return Response.json({
      metas: Array.from({ length: 20 }, (_, n) => ({
        id: `tt${n}`,
        type: "movie",
        name: `Film ${n}`,
        poster: "p",
        background: "b",
        releaseInfo: "2001",
        genres: ["Family"],
      })),
    });
  }
  return Response.json({
    page,
    // A show's own page: Pier looks up whether it is made for children (BUG 581).
    genres: [{ id: 10762 }],
    results: Array.from({ length: 20 }, (_, n) => ({
      id: start + n,
      title: `${cap} ${start + n}`,
      name: `${cap} ${start + n}`,
      poster_path: "/p.jpg",
      backdrop_path: "/b.jpg",
      release_date: "2001-01-01",
      first_air_date: "2001-01-01",
      genre_ids: [10751],
      original_language: "en",
    })),
  });
}) as typeof fetch;

const { useKidsRows } = await import("../src/views/kids/use-kids-rows.ts");

let kids!: ReturnType<typeof useKidsRows>;
let setAge!: (age: number) => void;
function Kids({ tmdbKey }: { tmdbKey: string }) {
  const [age, set] = React.useState(9);
  setAge = set;
  kids = useKidsRows(tmdbKey, age, true);
  return null;
}
const wait = (ms: number) => act(() => new Promise<void>((done) => setTimeout(done, ms)));
async function until(what: () => boolean) {
  for (let i = 0; i < 200 && !what(); i++) await wait(10);
}
const online = () => act(async () => void window.dispatchEvent(new Event("online")));
const row = (key: string) => kids.rows.find((r) => r.key === key);

for (const key of ["", "k"])
  test(`Kids fills itself when the connection is back (${key ? "with" : "without"} TMDB)`, async () => {
    down = () => true;
    asked = [];
    const page = await renderElement(<Kids tmdbKey={key} />);
    await until(() => asked.length >= (key ? 8 : 2));
    await wait(50);
    assert.equal(kids.rows.length, 0);
    down = () => false;
    busy = !key;
    await online();
    await wait(50);
    busy = false;
    await online();
    await until(() => kids.rows.length > 0);
    assert.equal(kids.rows.length > 1, true);
    if (key) assert.ok(kids.hero.length > 0);
    await page.unmount();
  });

test("only what is missing is added, and nothing is asked for once all is there", async () => {
  down = (url) => url.searchParams.get("with_genres") === "12,10751";
  const page = await renderElement(<Kids tmdbKey="k2" />);
  await until(() => kids.rows.length > 0);
  await wait(50);
  assert.equal(row("adventures-kids"), undefined);
  await act(async () => kids.loadMore("animated-movies"));
  await until(() => row("animated-movies")!.metas.length === 40);
  const hero = kids.hero;
  down = () => false;
  await online();
  await until(() => !!row("adventures-kids"));
  assert.ok(row("adventures-kids"));
  assert.equal(row("animated-movies")!.metas.length, 40);
  assert.equal(kids.hero, hero);
  asked = [];
  await online();
  await wait(50);
  assert.deepEqual(asked, []);
  await page.unmount();
});

test("a next page that fails is asked for again", async () => {
  down = () => false;
  const page = await renderElement(<Kids tmdbKey="k3" />);
  await until(() => !!row("kids-tv"));
  down = () => true;
  await act(async () => kids.loadMore("kids-tv"));
  await wait(50);
  assert.equal(row("kids-tv")!.hasMore, true);
  down = () => false;
  await act(async () => kids.loadMore("kids-tv"));
  await until(() => row("kids-tv")!.metas.length === 40);
  assert.equal(row("kids-tv")!.metas.length, 40);

  // A younger child: the rows of the older one don't stay.
  const before = row("g-pg-picks");
  await act(async () => setAge(4));
  await until(() => row("g-pg-picks") !== before);
  assert.equal(row("kids-tv")!.metas.length, 20);
  await page.unmount();
});

test("a retry while a younger child's rows load doesn't keep the older child's", async () => {
  down = (url) => url.searchParams.get("with_genres") === "12,10751";
  const page = await renderElement(<Kids tmdbKey="k4" />);
  await until(() => kids.rows.length > 0);
  await wait(50);
  const film = () => row("animated-movies")?.metas[0].name;
  assert.match(film()!, /^PG /);
  down = () => false;
  slow = true;
  await act(async () => setAge(3));
  // Nothing of the older child's is shown in the meantime either.
  assert.deepEqual([kids.rows, kids.hero], [[], []]);
  await wait(20);
  await online();
  await until(() => !!film());
  slow = false;
  assert.match(film()!, /^G /);
  assert.ok(kids.hero.every((one) => !one.name.startsWith("PG")));
  await page.unmount();
});
