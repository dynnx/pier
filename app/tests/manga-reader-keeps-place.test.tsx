import assert from "node:assert/strict";
import test from "node:test";
import "./helpers/picker-dom.tsx";
import * as React from "react";

const { createRoot } = await import("react-dom/client");
const { useReaderProgress } =
  await import("../src/views/manga/manga-reader/hooks/use-reader-progress.ts");
const { listMangaProgress } = await import("../src/lib/manga-progress.ts");

const manga = { id: "local::m", title: "A manga" };
const chapterOf = (id: string) => ({ id, chapter: "1", language: "en", pages: 10 });
const place = () => {
  const held = listMangaProgress("p").find((entry) => entry.id === manga.id);
  return held && [held.chapterId, held.page, held.fraction];
};

function reader(paged: boolean) {
  localStorage.clear();
  const host = document.createElement("div");
  const root = createRoot(host);
  const settled = { current: true };
  const scrollRef = { current: null };
  let completed = false;
  let isPrivate = false;
  function Reader(p: { page: number; fraction?: number; chapter: string; loading: boolean }) {
    useReaderProgress({
      pid: "p",
      manga,
      chapter: chapterOf(p.chapter),
      label: "Chapter 1",
      total: 10,
      currentPage: p.page,
      index: 0,
      loading: p.loading,
      failed: false,
      paged,
      book: false,
      readingPosition:
        p.fraction === undefined ? undefined : { page: p.page, fraction: p.fraction },
      settled,
      scrollRef,
      isDisabled: () => isPrivate,
      onCompleted: () => (completed = true),
    });
    return null;
  }
  return {
    at: (page: number, fraction?: number, chapter = "c1", loading = false) =>
      React.act(async () =>
        root.render(<Reader page={page} fraction={fraction} chapter={chapter} loading={loading} />),
      ),
    leave: () => React.act(async () => root.unmount()),
    hide: () => (isPrivate = true),
    completed: () => completed,
  };
}

test("a strip that keeps moving, as with auto scroll, still saves the place", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000 });
  const r = reader(false);
  for (let step = 1; step <= 80; step++) {
    await r.at(Math.floor(step / 20), (step % 20) / 20);
    t.mock.timers.tick(100);
  }
  const held = place();
  assert.ok(held, "eight seconds of reading and nothing saved");
  assert.ok((held[1] as number) >= 3, `saved page ${held[1]} is far behind`);
  await r.leave();
});

test("the place is saved at once when the reader is left", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000 });
  const r = reader(true);
  await r.at(3);
  t.mock.timers.tick(1000);
  await r.at(4);
  t.mock.timers.tick(100);
  await r.leave();
  assert.deepEqual(place(), ["c1", 5, undefined]);
});

test("and when the window goes away", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000 });
  const r = reader(false);
  await r.at(3, 0.5);
  t.mock.timers.tick(1000);
  await r.at(4, 0.25);
  window.dispatchEvent(new window.Event("pagehide"));
  assert.deepEqual(place(), ["c1", 5, 0.25]);
  await r.leave();
});

test("leaving saves nothing for a private read, a chapter left behind or a finished one", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000 });
  const secret = reader(true);
  await secret.at(3);
  secret.hide();
  t.mock.timers.tick(1000);
  await secret.at(4);
  await secret.leave();
  assert.equal(place(), undefined);

  const moved = reader(true);
  await moved.at(3);
  t.mock.timers.tick(1000);
  await moved.at(4);
  await moved.at(0, undefined, "c2", true);
  await moved.leave();
  assert.deepEqual(place(), ["c1", 4, undefined]);
  localStorage.clear();

  const done = reader(true);
  await done.at(10);
  assert.ok(done.completed());
  t.mock.timers.tick(1000);
  await done.leave();
  assert.equal(place(), undefined, "the finish is recorded by the reader itself");
});

test("closing right after opening leaves the held place as it was", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000 });
  const first = reader(false);
  await first.at(6, 0.4);
  t.mock.timers.tick(1000);
  await first.leave();
  const held = localStorage.getItem("harbor.mangaread.v1.p")!;
  const again = reader(false);
  localStorage.setItem("harbor.mangaread.v1.p", held);
  await again.at(6);
  await again.at(0, 0);
  t.mock.timers.tick(100);
  await again.leave();
  assert.deepEqual(place(), ["c1", 7, 0.4]);
});

test("read panel by panel, the place in a page is saved with it", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000 });
  const r = reader(true);
  await r.at(3, 0.1);
  t.mock.timers.tick(1000);
  await r.at(3, 0.7);
  t.mock.timers.tick(1000);
  assert.deepEqual(place(), ["c1", 4, 0.7]);
  await r.leave();
});
