import assert from "node:assert/strict";
import test from "node:test";
import "./helpers/picker-dom.tsx";
import * as React from "react";
import type { PagePanels } from "../src/lib/manga/panels/find.ts";

const { createRoot } = await import("react-dom/client");
const { usePanelReading } =
  await import("../src/views/manga/manga-reader/hooks/use-panel-reading.ts");
const { panelReader } = await import("../src/lib/manga/panels/reader.ts");
type Place = { page: number; fraction: number } | undefined;

const half = (y: number) => ({ x: 0.05, y, w: 0.9, h: 0.28 });
const three: PagePanels = { width: 800, height: 1200, boxes: [half(0.02), half(0.35), half(0.68)] };
const whole: PagePanels = { width: 800, height: 1200, boxes: [] };

/** What the reader does with it, on pages that were looked at before or never answer. */
async function open(found: Array<PagePanels | null>, at: { page?: number; place?: Place } = {}) {
  const chapterKey = `c${Math.random()}`;
  const pages = found.map((_, i) => ({ url: `https://pages.test/${chapterKey}/${i}.png` }));
  const answers = new Map<string, (page: PagePanels | null) => void>();
  panelReader.known = (key) => {
    const i = pages.findIndex((page) => key.endsWith(page.url));
    return found[i] ?? undefined;
  };
  panelReader.find = (key) => new Promise((done) => void answers.set(key, done));
  const seen = { reading: null as unknown as ReturnType<typeof usePanelReading>, page: 0 };
  function Reader() {
    const [page, setPage] = React.useState(at.page ?? 0);
    const [place, setPlace] = React.useState<Place>(at.place);
    seen.page = page;
    seen.reading = usePanelReading({
      on: true,
      chapterKey,
      pages,
      page: Math.min(page, pages.length - 1),
      complete: page >= pages.length,
      rtl: false,
      place,
      setPlace,
      nextPage: () => setPage((p) => p + 1),
      prevPage: () => setPage((p) => Math.max(0, p - 1)),
    });
    return null;
  }
  const root = createRoot(document.createElement("div"));
  await React.act(async () => root.render(<Reader />));
  await React.act(async () => seen.reading.setScreen({ width: 1200, height: 800 }));
  return {
    where: () => [seen.page, seen.reading.stop, seen.reading.stops.length],
    place: () => seen.reading.place,
    step: (...dirs: Array<"next" | "prev">) =>
      React.act(async () => {
        for (const dir of dirs) seen.reading.step(dir);
      }),
    answer: (page: PagePanels | null) =>
      React.act(async () => {
        for (const [key, done] of answers)
          if (key.endsWith(pages[seen.page].url)) {
            found[seen.page] = page;
            done(page);
          }
      }),
    picture: () => React.act(async () => seen.reading.onPicture(1.5)),
    close: () => React.act(async () => root.unmount()),
  };
}

test("goes through the panels, on to the next page and back to its last panel", async () => {
  const r = await open([three, whole, three]);
  assert.deepEqual(r.where(), [0, 0, 3]);
  await r.step("next");
  await r.step("next");
  assert.deepEqual(r.where(), [0, 2, 3]);
  await r.step("next");
  assert.deepEqual(r.where(), [1, 0, 1]);
  assert.equal(r.place(), undefined, "a page read whole has no place in it");
  await r.step("prev");
  assert.deepEqual(r.where(), [0, 2, 3]);
  await r.step("next");
  await r.step("next");
  assert.deepEqual(r.where(), [2, 0, 3]);
  await r.step("next", "next");
  assert.deepEqual(r.where(), [2, 2, 3], "two presses before the screen is drawn count twice");
  await r.step("next");
  assert.equal(r.where()[0], 3);
  await r.step("prev");
  assert.deepEqual(r.where(), [2, 2, 3]);
  await r.close();
});

test("opens at the panel it was left at, also while the page is still looked at", async () => {
  const r = await open([null, null], { page: 1, place: { page: 1, fraction: 0.5 } });
  assert.deepEqual(r.place(), { page: 1, fraction: 0.5 });
  await r.answer(three);
  assert.deepEqual(r.where(), [1, 1, 3]);
  await r.close();
});

test("the place is how far down the page the panel is, so a strip can use it too", async () => {
  const flat = (y: number, x = 0.05, w = 0.9) => ({ x, y, w, h: 0.05 });
  const page: PagePanels = {
    width: 800,
    height: 1200,
    boxes: [flat(0.02), flat(0.09), flat(0.16), { x: 0.05, y: 0.4, w: 0.9, h: 0.5 }],
  };
  const r = await open([page]);
  await r.step("next");
  assert.ok(Math.abs(r.place()!.fraction - 0.115) < 0.01, String(r.place()!.fraction));
  await r.step("next", "next");
  assert.ok(Math.abs(r.place()!.fraction - 0.65) < 0.01);
  await r.close();

  // Panels side by side are as far down as each other, and still each is found again.
  const row: PagePanels = {
    width: 800,
    height: 1200,
    boxes: [flat(0.02), flat(0.1, 0.05, 0.28), flat(0.1, 0.36, 0.28), flat(0.1, 0.67, 0.28)],
  };
  for (let stop = 0; stop < 4; stop += 1) {
    const first = await open([row]);
    for (let i = 0; i < stop; i += 1) await first.step("next");
    const place = first.place();
    await first.close();
    const again = await open([row], { place });
    assert.deepEqual(again.where(), [0, stop, 4]);
    await again.close();
  }
});

test("a page that can't be looked at is shown whole and does not hold up reading", async () => {
  const r = await open([null, three]);
  await r.step("next");
  assert.deepEqual(r.where(), [1, 0, 3], "without a picture a press goes on");
  await r.step("prev");
  await r.picture();
  await r.answer(null);
  assert.deepEqual(r.where(), [0, 0, 1]);
  await r.step("next");
  assert.deepEqual(r.where(), [1, 0, 3]);
  await r.close();
});
