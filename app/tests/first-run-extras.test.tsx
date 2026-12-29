// The steps after the first two: resume, taste, and every row of Extras doing the real thing.
import assert from "node:assert/strict";
import test from "node:test";
import { act, chapter, click, find, openFirstRun, pause, saved } from "./helpers/first-run-dom.tsx";

const { SUBLING_TV_DEFAULTS } = await import("../src/lib/subling/tv/config.ts");
const { getVoteEntries } = await import("../src/lib/feed/preferences.ts");
const { readPlaylists } = await import("../src/lib/iptv/playlists-store.ts");

const { resolveConfirmAction } = await import("../src/lib/confirm-action.ts");

const ONBOARDING = "harbor.onboarding";
const flags = () => JSON.parse(localStorage.getItem(ONBOARDING) ?? "{}");
const profiles = () => JSON.parse(localStorage.getItem("harbor.profiles.v1") ?? "{}");
const at = (n: number, more: object = {}) => ({
  onboarded: false,
  nudges: {},
  setup: {
    at: n,
    flow: 2,
    seen: n,
    film: "ja",
    picked: false,
    learning: false,
    answered: true,
    before: SUBLING_TV_DEFAULTS,
    without: true,
    picks: [],
    voted: [],
    extras: {},
    ...more,
  },
});
const next = () => click(find("[data-first-run-next]"));
const extra = (id: string) => find<HTMLButtonElement>(`[data-extra="${id}"]`);
async function resume(store: object, run: (seen: { done: number }) => Promise<void>) {
  const { seen, unmount } = await openFirstRun(undefined, { [ONBOARDING]: store });
  try {
    await run(seen);
  } finally {
    await unmount();
  }
}

test("closed halfway, with picks: the same step, the same picks, and taking one back works", async () => {
  const pick = (id: string, name: string) => ({ id, name, type: "series", kind: "anime" });
  const both = [pick("tt1", "One"), pick("tt2", "Two")];
  await resume(at(3, { picks: both, voted: [] }), async () => {
    assert.equal(chapter(), "taste");
    await next();
    assert.deepEqual(
      getVoteEntries().map((v) => [v.id, v.vote, v.anime]).sort(),
      [["tt1", "up", true], ["tt2", "up", true]],
    );
    assert.equal(flags().setup.voted.length, 2);
  });
});

test("taste: a title is chosen on the wall and is loved after going on", () =>
  resume(at(3), async () => {
    const tile = find("[data-first-run-taste]")!;
    assert.match(tile.getAttribute("aria-label") ?? tile.textContent!, /Attack on Titan/);
    await click(tile);
    await next();
    assert.deepEqual(
      getVoteEntries().map((v) => [v.id, v.name]),
      [["tt2560140", "Attack on Titan"]],
    );
  }));

test("the theme is the one in Settings", () =>
  resume(at(4), async () => {
    await click(find("[data-look='nord']"));
    assert.equal(saved().theme.preset, "nord");
    await click(find("[data-look='studio']"));
    assert.equal(saved().theme.preset, "studio");
  }));

test("Escape's Back leaves the dialog first, then the step", () =>
  resume(at(5), async () => {
    await click(extra("live"));
    await click(find("[data-tv-modal-close]"));
    assert.equal(chapter(), "things");
    await click(find("[data-tv-modal-close]"));
    assert.equal(chapter(), "yours");
  }));

test("add-ons and manga open the app's own windows", () =>
  resume(at(5), async () => {
    for (const id of ["list", "manga"]) {
      if (id === "manga" && !extra(id)) continue;
      await click(extra(id));
      const open = [...document.querySelectorAll("[role='dialog']")].filter((d) => !d.hasAttribute("data-first-run"));
      assert.equal(open.length, 1, id);
      const close = open[0].querySelector<HTMLElement>("[data-tv-modal-close], [aria-label='Close'], button");
      await click(close);
      await pause(300);
    }
  }));

test("in the browser there is no Discord switch", () =>
  resume(at(5), async () => assert.ok(!find("[data-discord]"))));

test("not learning before, learning now, resumed, Just watch: Subling is off again", () =>
  resume(at(2, { learning: true, seen: 5 }), async () => {
    await click(find("[data-first-run-just]"));
    await next();
    assert.equal(saved().sublingTv.on, false);
    assert.equal(saved().sublingInPlayer, false);
  }));

test("without internet the posters show names instead of broken pictures", () =>
  resume(at(3), async () => {
    const tiles = () => [...document.querySelectorAll<HTMLElement>("[data-first-run-taste]")];
    assert.ok(tiles().length > 50);
    await act(() =>
      document.querySelectorAll("[data-first-run-taste] img").forEach((i) => void i.dispatchEvent(new window.Event("error"))),
    );
    assert.match(find("[data-first-run-taste]")!.textContent!, /Attack on Titan/);
  }));
