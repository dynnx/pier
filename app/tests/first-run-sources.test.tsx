// "Where should Pier play from?" in setup, and the same question in Settings.
import assert from "node:assert/strict";
import test from "node:test";
import {
  act,
  app,
  chapter,
  click,
  find,
  openFirstRun,
  pause,
  press,
  saved,
} from "./helpers/first-run-dom.tsx";

const { SUBLING_TV_DEFAULTS } = await import("../src/lib/subling/tv/config.ts");
const { readProgress } = await import("../src/lib/first-run/progress.ts");
const { sourceFields, sourcesNow, sourcesPatch } = await import("../src/lib/first-run/sources.ts");
const { DEFAULT: DEFAULTS } = await import("../src/lib/settings/defaults.ts");
const { kindsOn } = await import("../src/lib/anime-source.ts");

const setup = (more: object = {}) => ({
  "harbor.onboarding": {
    onboarded: false,
    nudges: {},
    setup: {
      flow: 3,
      at: 3,
      seen: 6,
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
  },
});
const open = async (
  body: () => Promise<void>,
  stored: Record<string, object> = setup(),
  settings?: object,
) => {
  const { unmount } = await openFirstRun(settings, stored);
  try {
    await body();
  } finally {
    await unmount();
  }
};
const source = (id: string) => find(`[data-source="${id}"]`)!;
const how = (id: string) => find(`[data-how="${id}"]`)!;
const on = () =>
  [...document.querySelectorAll("[data-source][aria-pressed='true']")].map((b) =>
    b.getAttribute("data-source"),
  );
const next = () => click(find("[data-first-run-next]"));
const FIELDS = [
  "torrentsDisabled",
  "directTorrentStream",
  "neverWithoutDebrid",
  "animeSourcesOff",
  "animeSourceOrder",
  "animeSourceStart",
  "torrentYes",
] as const;
const held = () => JSON.stringify(FIELDS.map((k) => (saved() as Record<string, unknown>)[k]));

test("nothing is chosen at first, and going on or skipping keeps what Pier does today", async () => {
  for (const leave of [next, () => click(find("[data-first-run-skip]"))])
    await open(async () => {
      assert.equal(chapter(), "sources");
      assert.deepEqual(on(), []);
      assert.ok(!find("[data-how]"));
      const was = held();
      await leave();
      assert.equal(held(), was);
    });
});

test("only online: torrents and own files are off, everywhere they are shown", () =>
  open(async () => {
    await click(source("online"));
    await next();
    assert.equal(chapter(), "taste");
    assert.equal(saved().torrentsDisabled, true);
    assert.deepEqual(kindsOn(saved()), ["online"]);
  }));

test("torrents ask how in the same step and say who can see the address", () =>
  open(async () => {
    await click(source("torrents"));
    assert.ok(how("debrid") && how("direct"));
    assert.match(find("[data-first-run-body]")!.textContent!, /can see your internet address/);
    await click(how("debrid"));
    await next();
    assert.equal(saved().torrentsDisabled, false);
    assert.equal(saved().neverWithoutDebrid, true);
    assert.deepEqual(kindsOn(saved()), ["torrents"]);
    await click(find("[data-first-run-back]"));
    assert.deepEqual(on(), ["torrents"]);
    await click(how("direct"));
    assert.match(find("[data-first-run-body]")!.textContent!, /can see your internet address/);
    await next();
    assert.equal(saved().neverWithoutDebrid, false);
    assert.notEqual(saved().torrentYes, true, "the first direct torrent still asks");
  }));

test("a choice made and then skipped counts; taken back again, it changes nothing", async () => {
  await open(async () => {
    await click(source("local"));
    await click(find("[data-first-run-skip]"));
    assert.deepEqual(kindsOn(saved()), ["local"]);
  });
  await open(async () => {
    const was = held();
    await click(source("local"));
    await next();
    assert.notEqual(held(), was);
    await click(find("[data-first-run-back]"));
    await click(source("local"));
    await next();
    assert.equal(held(), was);
  });
});

test("closed halfway: the same choice, not saved yet", async () => {
  let stored: object = {};
  await open(async () => {
    await click(source("torrents"));
    await click(how("debrid"));
    await pause(60);
    const flags = JSON.parse(localStorage.getItem("harbor.onboarding")!);
    // Every opening here makes a new profile.
    stored = { ...flags, setup: { ...flags.setup, profile: undefined } };
    assert.equal(saved().neverWithoutDebrid, false);
  });
  await open(
    async () => {
      assert.deepEqual(on(), ["torrents"]);
      assert.equal(how("debrid").getAttribute("aria-checked"), "true");
      await next();
      assert.equal(saved().neverWithoutDebrid, true);
    },
    { "harbor.onboarding": stored },
  );
});

test("settings that sign-in brings along are the answer", () =>
  open(async () => {
    await click(source("local"));
    await act(() => app.settings.update({ torrentsDisabled: true, animeSourcesOff: ["torrents"] }));
    assert.deepEqual(on(), ["online", "local"]);
    const was = held();
    await next();
    assert.equal(held(), was);
  }));

test("the keyboard reaches every choice, and Enter on one chooses", () =>
  open(async () => {
    assert.ok(document.activeElement === source("torrents"));
    await press("Enter");
    assert.deepEqual(on(), ["torrents"]);
    assert.equal(chapter(), "sources");
  }));

test("an older setup closed halfway goes on at the same question", () => {
  const raw = (at: number) => ({ ...setup()["harbor.onboarding"].setup, flow: 2, at, seen: at });
  assert.deepEqual(
    [1, 2, 3, 4, 5].map((n) => readProgress(raw(n))!.at),
    [1, 2, 4, 5, 6],
  );
});

test("the start of the anime page never stands on a source that is off", () => {
  const now = { ...app.settings.settings, animeSourceStart: "torrents" as const };
  const patch = sourcesPatch(now, { kinds: ["online"] });
  assert.equal(patch.animeSourceStart, "all");
});

test("changing one source leaves another's settings as they were", () => {
  const now = {
    ...app.settings.settings,
    torrentsDisabled: false,
    directTorrentStream: false,
    animeSourcesOff: [] as never[],
  };
  assert.deepEqual(sourcesNow(now).kinds, ["online", "local"]);
  const patch = sourcesPatch(now, { kinds: ["online"], how: "direct" });
  assert.ok(
    !("directTorrentStream" in patch) &&
      !("torrentsDisabled" in patch) &&
      !("neverWithoutDebrid" in patch),
  );
});

test("one answer changes only itself", () => {
  const fields = { ...sourceFields(DEFAULTS), animeSourcesOff: ["torrents" as const] };
  // Hidden on a page only, torrents stay on for everything else.
  const patch = sourcesPatch(fields, { kinds: ["online"] });
  assert.ok(!("torrentsDisabled" in patch));
  assert.deepEqual(patch.animeSourcesOff, ["torrents", "local"]);
  // Off as a setting, a debrid service still plays them: the page keeps offering them.
  const off = { ...sourceFields(DEFAULTS), torrentsDisabled: true };
  assert.deepEqual(sourcesPatch(off, { kinds: ["online"] }).animeSourcesOff, ["local"]);
});
