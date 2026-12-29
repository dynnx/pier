// The new anime page's switches: one section, one menu choice, numbers for long shows, children keep today's page.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { act, app, click, find, openFirstRun } from "./helpers/first-run-dom.tsx";

const { createElement } = await import("react");
const { AnimePageSection } = await import("../src/views/settings/anime-panel/page-section.tsx");
const { EpisodeNumbers } = await import("../src/views/detail/anime-source/episode-numbers.tsx");
const { LookSwitch } = await import("../src/views/detail/anime-source/tool-line.tsx");
const { StudioRail } = await import("../src/chrome/studio/studio-rail.tsx");
const anime = await import("../src/lib/anime-source.ts");

const buttons = () => [...document.querySelectorAll<HTMLElement>("button")];
const named = (text: string) => buttons().find((b) => b.textContent?.trim() === text);
const page = () => document.body.textContent ?? "";
const shown = async (setup: () => unknown, settings: object, body: () => Promise<void>) => {
  const { unmount } = await openFirstRun(settings, {}, { setup: setup as never });
  try {
    await body();
  } finally {
    await unmount();
  }
};

test("one section holds the page and the menu, and changes the settings that were there", () =>
  shown(AnimePageSection, {}, async () => {
    assert.match(page(), /Anime page and menu/);
    assert.match(page(), /Menu style/);
    assert.match(page(), /Collapse menu/);
    assert.doesNotMatch(page(), /add-?ons?\b/i);
    await click(named("Old"));
    assert.equal(app.settings.settings.studioMenuStyle, "panel");
    await click(named("New"));
    assert.equal(app.settings.settings.studioMenuStyle, "classic");
    await act(() => app.settings.update({ animeSourceSwitch: false }));
    assert.doesNotMatch(page(), /Torrent streaming/, "the old page has no sources to set");
    assert.match(page(), /Menu style/);
  }));

test("the old menu has a panel of its own and none of the new look", () =>
  shown(StudioRail as never, { studioMenuStyle: "panel" }, async () => {
    assert.ok(find("[data-studio-rail]"));
    assert.equal(document.documentElement.dataset.classicSide, undefined);
    await act(() => app.settings.update({ studioMenuHidden: true }));
    assert.equal(document.documentElement.dataset.classicSide, undefined);
  }));

test("a thousand episodes fit as numbers, and the one that plays is marked", () => {
  const episodes = Array.from({ length: 1000 }, (_, i) => ({ id: i + 1, number: i + 1, title: "" }));
  const chosen: number[] = [];
  const Grid = () =>
    createElement(EpisodeNumbers, {
      episodes: episodes as never,
      chosen: 700,
      onChoose: (ep) => chosen.push(ep.number),
      progressFor: (ep) => ({ ratio: ep.number === 5 ? 0.4 : 0, watched: ep.number < 5 }),
    });
  return shown(Grid, {}, async () => {
    assert.equal(document.querySelectorAll("[data-ep]").length, 1000);
    assert.equal(find("[aria-current]")?.textContent, "700");
    assert.match(find('[data-ep="1"]')!.getAttribute("aria-label")!, /Watched/);
    await click(find('[data-ep="1000"]'));
    assert.deepEqual(chosen, [1000]);
  });
});

test("the list's switches say which is on, for the eye and for a screen reader", () => {
  const got: string[] = [];
  const Row = () =>
    createElement(LookSwitch, { look: "pictures", onLook: (l) => got.push(l) });
  return shown(Row, {}, async () => {
    for (const id of ["pictures", "numbers"]) {
      const b = find(`[data-list="${id}"]`)!;
      assert.ok(b.getAttribute("aria-label"), id);
      assert.equal(b.getAttribute("aria-pressed") ?? b.getAttribute("aria-checked"), String(id === "pictures"));
      await click(b);
    }
    assert.deepEqual(got.sort(), ["numbers", "pictures"]);
  });
});

test("the new page follows its switch", async () => {
  let on: boolean | null = null;
  const Look = () => ((on = anime.useNewAnimePage()), null);
  await shown(Look, {}, async () => {
    assert.equal(on, true);
    await act(() => app.settings.update({ animeSourceSwitch: false }));
    assert.equal(on, false);
  });
});

test("a child keeps the page as it was", async () => {
  let on: boolean | null = null;
  const Look = () => ((on = anime.useNewAnimePage()), null);
  const base = { avatar: null, passwordHash: null, createdAt: 1, color: "#111" };
  const { unmount } = await openFirstRun(
    { animeSourceSwitch: true },
    {
      "harbor.profiles.v1": {
        activeId: "kid",
        profiles: [
          { ...base, id: "adult", name: "Ann", isPrimary: true },
          { ...base, id: "kid", name: "Kid", isPrimary: false, kid: { age: 7, curfewMinutes: null, parentPinHash: null } },
        ],
      },
    },
    { setup: Look },
  );
  assert.ok(app.profiles.activeProfile?.kid);
  assert.equal(on, false);
  await unmount();
});

test("nothing on the page is called an add-on", () => {
  for (const f of ["episode-place", "tool-line", "source-line", "episode-numbers"]) {
    const code = readFileSync(new URL(`../src/views/detail/anime-source/${f}.tsx`, import.meta.url), "utf8");
    const words = [...code.matchAll(/\bt\(\s*"([^"]+)"/g)].map((m) => m[1]);
    assert.deepEqual(words.filter((w) => /add-?ons?\b/i.test(w)), [], f);
  }
});

test("a source that plays nothing is not tried for ever", () => {
  const code = readFileSync(new URL("../src/views/player.tsx", import.meta.url), "utf8");
  const stops = code.match(/if \(\(src\.attempt \?\? 0\) >= MAX_AUTORETRY_ATTEMPTS\) return;/g) ?? [];
  assert.equal(stops.length, 2, "after an error, and after too long a wait");
});

test("the same season under a name that came later, but not another season", async () => {
  const { sameSeason } = await import("@/views/detail/anime-source/episode-place");
  const eps = [{ id: 11 }, { id: 12 }];
  assert.ok(sameSeason("", "s1", null, []), "not known yet when it started");
  assert.ok(sameSeason("kitsu", "tvdb:1", 12, eps));
  assert.ok(!sameSeason("s1", "s2", 99, eps));
  assert.ok(!sameSeason("-", "s2", null, eps));
});

test("a broken choice of sources is the usual one", async () => {
  const { kindsOn } = await import("@/lib/anime-source");
  const broken = { animeSourceOrder: null, animeSourcesOff: null } as never;
  assert.deepEqual(kindsOn(broken), ["local", "torrents", "online"]);
});
