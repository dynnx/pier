import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  FILM_ORDER,
  FILMS,
  filmLanguageOf,
  filmsFor,
  LINE_COUNT,
  LINE_GAP,
  LINE_ON,
  lineAt,
  lineTokens,
  nativeFilmLanguage,
  playhead,
  sublingCode,
  watchAndLearn,
} from "../src/lib/first-run/films.ts";
import { learningOn, learningPatch, sublingPair } from "../src/lib/first-run/learning.ts";
import {
  needsWelcome,
  parseOnboardingFlags,
  WELCOME_VERSION,
  welcomeGate,
} from "../src/lib/onboarding.tsx";
import { mergeLoved } from "../src/lib/first-run/loved.ts";
import { LEARN_ROW, LOVED_ROW, orderHomeDefaults } from "../src/lib/home-defaults.ts";
import { SUBLING_TV_DEFAULTS } from "../src/lib/subling/tv/config.ts";
import { BP_ONBOARD_STEPS } from "../src/views/big-picture/onboarding/bp-onboard-steps.ts";
import type { HomeRow } from "../src/views/home/home-types.ts";

const meta = (id: string, name = id) => ({ id, name, type: "movie" as const });

test("every preview film has three lines in every language, with something to look up", () => {
  for (const lang of FILM_ORDER) {
    for (let i = 0; i < LINE_COUNT; i += 1) {
      const tokens = lineTokens(lang, i);
      assert.ok(tokens.length > 0, `${lang} line ${i}`);
      assert.ok(
        tokens.some((tk) => tk.gloss),
        `${lang} line ${i} has a word`,
      );
    }
  }
});

test("Japanese and Chinese lines carry readings over their words", () => {
  for (const lang of ["ja", "zh"] as const) {
    const parts = [0, 1, 2].flatMap((i) => lineTokens(lang, i)).flatMap((tk) => tk.parts);
    assert.ok(
      parts.some((p) => p.rt),
      lang,
    );
  }
  const english = [0, 1, 2].flatMap((i) => lineTokens("en", i)).flatMap((tk) => tk.parts);
  assert.ok(english.every((p) => !p.rt));
});

test("the lines follow the progress bar, with a gap between them", () => {
  assert.equal(lineAt(0), 0);
  assert.equal(lineAt(LINE_ON + 0.1), -1);
  assert.equal(lineAt(LINE_ON + LINE_GAP + 0.1), 1);
  assert.equal(lineAt((LINE_ON + LINE_GAP) * 2 + 0.1), 2);
  assert.equal(lineAt((LINE_ON + LINE_GAP) * 3 + 0.1), 0, "loops");
  const film = FILMS.ja;
  assert.ok(playhead(film, 2).at > playhead(film, 1).at);
  assert.ok(playhead(film, 1).at < playhead(film, 1).total);
});

test("the films to pick from never include the viewer's own language", () => {
  assert.equal(nativeFilmLanguage("ru"), "en");
  assert.equal(nativeFilmLanguage("ko"), "ko");
  for (const own of FILM_ORDER) assert.ok(!filmsFor(own).includes(own));
  assert.equal(filmLanguageOf("zh-CN"), "zh");
  assert.equal(filmLanguageOf("xx"), null);
  assert.equal(sublingCode("zh"), "zh-CN");
});

test("Watch and learn puts the language being learned first and leaves out your own", () => {
  const row = watchAndLearn("zh-CN", "en");
  assert.equal(row[0].id, FILMS.zh.imdb);
  assert.ok(!row.some((m) => m.id === FILMS.en.imdb));
  assert.equal(new Set(row.map((m) => m.id)).size, row.length);
  assert.ok(row.every((m) => m.background && m.poster));
});

test("saving with learning on turns Subling on for the film's language", () => {
  const settings = { sublingTv: SUBLING_TV_DEFAULTS, preferredSubLangs: ["Spanish", "English"] };
  const patch = learningPatch(settings, { native: "en", film: "ja", learning: true });
  assert.equal(patch.sublingInPlayer, true);
  assert.equal(patch.sublingTv?.on, true);
  assert.equal(patch.sublingTv?.learning, "ja");
  // The viewer's language is already in the list, so an older install keeps its own order.
  assert.deepEqual(patch.preferredSubLangs, ["Spanish", "English"]);
  const fresh = learningPatch(
    { ...settings, preferredSubLangs: ["English"] },
    {
      native: "es",
      film: "ja",
      learning: true,
    },
  );
  assert.deepEqual(fresh.preferredSubLangs, ["Spanish", "English"]);
  assert.deepEqual(sublingPair({ native: "en", film: "zh", learning: true }), {
    learning: "zh-CN",
    native: "en",
  });
});

test("saving with learning off turns learning off and leaves the player overlay alone", () => {
  const settings = {
    sublingTv: { ...SUBLING_TV_DEFAULTS, on: true },
    preferredSubLangs: [] as string[],
  };
  const patch = learningPatch(settings, { native: "fr", film: "ja", learning: false });
  assert.equal("sublingInPlayer" in patch, false);
  assert.equal(patch.sublingTv?.on, false);
  assert.equal(patch.preferredSubLangs?.length, 1);
  assert.equal(sublingPair({ native: "fr", film: "ja", learning: false }), null);
});

test("learning-only parts never show for a kid", () => {
  const on = { sublingTv: { ...SUBLING_TV_DEFAULTS, on: true } };
  assert.equal(learningOn(on, false), true);
  assert.equal(learningOn(on, true), false);
  // Fresh settings: the overlay is on by default, but nobody is learning anything yet.
  assert.equal(learningOn({ sublingTv: SUBLING_TV_DEFAULTS }, false), false);
});

test("Because you loved these has no repeats, no loved titles and nothing already owned", () => {
  const merged = mergeLoved(
    [
      [meta("a"), meta("b"), meta("loved2"), meta("c")],
      [meta("b"), meta("x", "A"), meta("owned"), meta("d")],
    ],
    ["loved1", "loved2", "owned"],
  );
  const ids = merged.map((m) => m.id);
  assert.deepEqual(ids, ["a", "b", "c", "d"]);
  assert.equal(mergeLoved([[meta("a")]], [], 0).length, 0);
});

test("the new Home rows sit with the catalogs, after Because you watched", () => {
  const row = (key: string): HomeRow => ({
    key,
    type: "movie",
    name: key,
    metas: [],
    page: 1,
    hasMore: false,
  });
  const order = orderHomeDefaults([
    row(LEARN_ROW),
    row("tmdb-popular-movies"),
    row(LOVED_ROW),
    row("because-you-watched"),
  ]).map((r) => r.key);
  assert.deepEqual(order, ["because-you-watched", LOVED_ROW, LEARN_ROW, "tmdb-popular-movies"]);
});

test("Google TV setup asks how to watch right after picking the language", () => {
  const ids = BP_ONBOARD_STEPS.map((s) => s.id);
  assert.equal(ids[0], "language");
  assert.equal(ids[1], "watch");
});

const desktop = { kid: false, classic: false, bigPicture: false };

test("an install over Harbor or Pier 1.5 data never opens the welcome by itself", () => {
  // What an older Harbor or Pier leaves in harbor.onboarding: onboarded, no welcome marker.
  const old = parseOnboardingFlags(
    JSON.stringify({ onboarded: true, nudges: { "content-advisory": true, tmdb: true } }),
  );
  assert.equal(needsWelcome(old), false);
  assert.equal(welcomeGate({ ...desktop, onboarded: true, welcomed: !needsWelcome(old) }), "none");
  // The old answers stay as they were.
  assert.equal(old.nudges.tmdb, true);
  // A new install gets it, but not a child, and not in Big Picture.
  const fresh = { ...desktop, onboarded: false, welcomed: false };
  assert.equal(welcomeGate(fresh), "welcome");
  assert.equal(welcomeGate({ ...fresh, kid: true }), "none");
  assert.equal(welcomeGate({ ...fresh, bigPicture: true }), "none");
});

test("once the welcome marker is saved it never opens again", () => {
  const done = parseOnboardingFlags(
    JSON.stringify({ onboarded: true, nudges: {}, welcome: WELCOME_VERSION }),
  );
  assert.equal(needsWelcome(done), false);
  assert.equal(welcomeGate({ ...desktop, onboarded: true, welcomed: !needsWelcome(done) }), "none");
  // A fresh install has neither, and on a child's profile it waits for a grown-up.
  const fresh = parseOnboardingFlags(null);
  assert.equal(needsWelcome(fresh), true);
  assert.equal(welcomeGate({ ...desktop, kid: true, onboarded: false, welcomed: false }), "none");
});

test("a language without a preview film is still the viewer's own", () => {
  const settings = { sublingTv: SUBLING_TV_DEFAULTS, preferredSubLangs: ["Spanish"] };
  const choice = { native: "ru", film: "ja" as const, learning: true };
  assert.deepEqual(learningPatch(settings, choice).preferredSubLangs, ["Russian", "Spanish"]);
  assert.deepEqual(sublingPair(choice), { learning: "ja", native: "ru" });
});

test("only going on keeps the language someone is learning, a pressed film changes it", () => {
  const learns = (learning: string) => ({
    sublingTv: { ...SUBLING_TV_DEFAULTS, on: true, learning },
    preferredSubLangs: ["English"],
  });
  for (const code of ["ru", "nl", "ar", "zh-TW", "es"]) {
    const was = learns(code);
    // The preview starts with a film, but nobody pressed one.
    const film = code === "zh-TW" ? "zh" : code === "es" ? "es" : "ja";
    const choice = { native: "en", film, learning: true, picked: false } as const;
    const next = { ...was, ...learningPatch(was, choice) };
    assert.deepEqual(next.sublingTv, was.sublingTv, code);
    assert.equal(sublingPair(choice, was.sublingTv), null, code);
  }
  // Pier in another language is still told, and what is learned stays.
  const { sublingTv } = learns("ja");
  for (const picked of [false, true])
    assert.deepEqual(
      sublingPair(
        { native: "fr", film: "ja", learning: true, picked },
        { ...sublingTv, native: "en" },
      ),
      { learning: "ja", native: "fr" },
    );
  const pressed = { native: "en", film: "ko", learning: true, picked: true } as const;
  assert.equal(learningPatch(learns("ru"), pressed).sublingTv?.learning, "ko");
  assert.deepEqual(sublingPair(pressed, learns("ru").sublingTv), { learning: "ko", native: "en" });
  const again = { ...pressed, film: "zh" } as const;
  assert.equal(sublingPair(again, learns("zh-TW").sublingTv), null, "Traditional stays");
  // Pier is now in the language that was learned: that one can't stay.
  const own = { native: "ru", film: "ja", learning: true } as const;
  assert.deepEqual(sublingPair(own, learns("ru").sublingTv), { learning: "ja", native: "ru" });
});

test("both welcomes save Pier's language as the viewer's own", () => {
  const read = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");
  assert.match(
    read("components/first-run/first-run.tsx"),
    /const choice = \{ native: ui, film, learning, picked \}/,
  );
  assert.match(
    read("views/big-picture/onboarding/welcome/use-bp-watch-choice.ts"),
    /const choice = \{ native: ui, film, learning, picked \}/,
  );
});
