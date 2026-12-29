// "Share your setup": a link carries only what is on the list of what may go. A link from somebody
// else is read as if it was made to do harm.
// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import assert from "node:assert/strict";
// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import test from "node:test";
import "./_localstorage-stub.ts";
import { deflateSync, inflateSync, strToU8, strFromU8 } from "fflate";
import type { InstalledAddon } from "../src/lib/addon-store.ts";
import { isPortable } from "../src/lib/backup.ts";
import { getCustomThemes, saveCustomTheme, type CustomTheme } from "../src/lib/custom-themes.ts";
import type { Settings } from "../src/lib/settings.tsx";
import { DEFAULT } from "../src/lib/settings/defaults.ts";
import { ROW_KEYS } from "../src/lib/setup-share/allowed.ts";
import { goBack, readBefore, saveBefore, takeSetup } from "../src/lib/setup-share/apply.ts";
import { readSetupList } from "../src/lib/setup-share/gallery.ts";
import { ALL_PARTS, readSetup, type SharedSetup } from "../src/lib/setup-share/read.ts";
import { makeSetup } from "../src/lib/setup-share/share.ts";

const catalog = (type: string, id: string, name = id) => ({ type, id, name });
const addon = (transportUrl: string, id: string, ...catalogs: ReturnType<typeof catalog>[]) =>
  ({
    id,
    transportUrl,
    installedAt: 1,
    manifest: { id, name: id, catalogs },
  }) as unknown as InstalledAddon;

const OPEN = addon(
  "https://v3-cinemeta.strem.io/manifest.json",
  "com.linvo.cinemeta",
  catalog("movie", "top"),
);
const KEYED = addon(
  "https://lists.strem.fun/apikey=SECRETKEY1/manifest.json",
  "org.keyed",
  catalog("movie", "SECRETCAT1"),
);
const QUERY = addon(
  "https://lists.strem.fun/manifest.json?token=SECRETKEY2",
  "org.query",
  catalog("movie", "SECRETCAT2"),
);
const LOGIN = addon(
  "https://bob:SECRETKEY3@lists.strem.fun/manifest.json",
  "org.login",
  catalog("movie", "SECRETCAT3"),
);
const HOME = addon(
  "http://192.168.1.20:7000/manifest.json",
  "org.secrethome",
  catalog("movie", "SECRETCAT4"),
);
const OWN = addon(
  "https://secret-bobs-nas.example.com/manifest.json",
  "org.secretnas",
  catalog("movie", "SECRETCAT5"),
);
const ADDONS = [OPEN, KEYED, QUERY, LOGIN, HOME, OWN];

/** Every text field of the settings filled with a made-up secret, whatever the field is for. */
function salted(value: unknown, at = ""): unknown {
  if (typeof value === "string") return `SECRET ${at} ${value}`;
  if (value === null) return `SECRET ${at}`;
  if (Array.isArray(value)) return [...value, `SECRET ${at}[]`];
  if (typeof value === "object")
    return {
      ...Object.fromEntries(Object.entries(value!).map(([k, v]) => [k, salted(v, `${at}.${k}`)])),
      SECRETFIELD: "SECRET",
    };
  return value;
}
const inside = (code: string) =>
  strFromU8(
    inflateSync(
      Uint8Array.from(atob(code.slice(1).replace(/-/g, "+").replace(/_/g, "/")), (c) =>
        c.charCodeAt(0),
      ),
    ),
  );
const pack = (value: unknown) =>
  `1${btoa(
    String.fromCharCode(
      ...deflateSync(strToU8(typeof value === "string" ? value : JSON.stringify(value))),
    ),
  )
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "")}`;
const read = (value: unknown): SharedSetup => {
  const got = readSetup(pack(value));
  assert.ok(got.ok, JSON.stringify(got));
  return got.setup;
};
const all = { ...ALL_PARTS };

const mine: Settings = {
  ...DEFAULT,
  rowCardStyle: "tv",
  posterScale: 1.3,
  posterRadius: 20,
  heroFull: true,
  studioMenuStyle: "floating",
  studioRailHidden: ["together"],
  studioRailRecents: true,
  navCustomization: {
    order: ["music", "home", "shows"],
    hidden: ["games"],
    renamed: { shows: "SECRET Bob" },
  },
  theme: {
    ...DEFAULT.theme,
    preset: "nord",
    menuPosition: "top",
    topBarStyle: "words",
    fontPair: "plex",
  },
  homeRows: {
    ...DEFAULT.homeRows,
    order: [
      "cm-horror",
      "com.linvo.cinemeta-movie-top",
      "org.keyed-movie-SECRETCAT1",
      "org.query-movie-SECRETCAT2",
      "org.login-movie-SECRETCAT3",
      "org.secrethome-movie-SECRETCAT4",
      "org.secretnas-movie-SECRETCAT5",
      "list-SECRET",
      "source-SECRET",
      "cm-comedy",
    ],
    hidden: ["cm-popular", "list-SECRET"],
    renamed: { "cm-horror": "SECRET Bob's scary films" },
    numerals: ["cm-comedy"],
    heroSource: "cm-horror",
    customSources: [
      { id: "SECRET", title: "SECRET", folders: [{ url: "https://x.y/SECRET" }] },
    ] as never,
    listRows: ["SECRET"],
    shown: ["tmdb-airing-today"],
    cwTop: true,
    tilesOn: false,
  },
};

test("what is set up arrives as it was, on a Pier that has nothing yet", () => {
  const { code, link, left } = makeSetup(mine, ADDONS, all);
  assert.equal(link, `harbor://setup/${code}`);
  assert.equal(left, 7, "five private add-on rows, a list and an added source stay behind");
  for (const text of [link, code, `  ${link}/ \n`, `${link.slice(0, 40)}\n${link.slice(40)}`]) {
    const got = readSetup(text);
    assert.ok(got.ok);
    const { patch } = takeSetup(DEFAULT, got.setup, all, [OPEN], 5);
    const now = { ...DEFAULT, ...patch };
    assert.deepEqual(now.homeRows.order, [
      "cm-horror",
      "com.linvo.cinemeta-movie-top",
      "cm-comedy",
    ]);
    assert.deepEqual(now.homeRows.hidden, ["cm-popular"]);
    assert.deepEqual(now.homeRows.numerals, ["cm-comedy"]);
    assert.deepEqual(now.homeRows.shown, ["tmdb-airing-today"]);
    assert.equal(now.homeRows.heroSource, "cm-horror");
    assert.equal(now.homeRows.cwTop, true);
    assert.deepEqual(
      [now.rowCardStyle, now.posterScale, now.posterRadius, now.heroFull],
      ["tv", 1.3, 20, true],
    );
    assert.deepEqual(
      [now.studioMenuStyle, now.studioRailHidden, now.studioRailRecents],
      ["floating", ["together"], true],
    );
    assert.deepEqual(now.navCustomization, {
      order: ["music", "home", "shows"],
      hidden: ["games"],
      renamed: {},
    });
    assert.deepEqual(
      [now.theme.preset, now.theme.menuPosition, now.theme.topBarStyle, now.theme.fontPair],
      ["nord", "top", "words", "plex"],
    );
  }
});

test("a setup full of secrets gives none of them away", () => {
  const settings = salted(mine) as Settings;
  // What travels is still there, so the test does not pass because nothing goes along.
  settings.homeRows.order = [...mine.homeRows.order, "SECRET"];
  settings.homeRows.tiles = [
    { id: "SECRET", kind: "row", size: "full", source: "cm-horror", name: "SECRET" },
    { id: "a", kind: "row", size: "full", source: "org.keyed-movie-SECRETCAT1" },
    { id: "b", kind: "page", size: "third", source: "music", name: "SECRET" },
    { id: "c", kind: "page", size: "third", source: "SECRET" },
    { id: "d", kind: "banner", size: "SECRET" as never, source: "https://x.y/?key=SECRET" },
  ];
  settings.theme = {
    ...settings.theme,
    preset: "custom",
    backgroundImage: "https://x.y/SECRET.jpg",
    customFontId: "SECRET",
    customColors: {
      canvas: "#101010",
      surface: "#151515",
      elevated: "#202020",
      raised: "#303030",
      ink: "#fff",
      inkMuted: "#ccc",
      inkSubtle: "#aaa",
      edge: "#444444",
      accent: "#ff8800",
      danger: "#ff0000",
      SECRET: "SECRET",
    } as never,
  };
  const { code } = makeSetup(settings, ADDONS, all);
  const text = inside(code);
  assert.doesNotMatch(text, /secret|bob|https?:|192\.168|apikey|token/i);
  assert.match(text, /cm-horror/);
  assert.deepEqual(Object.keys(JSON.parse(text)).sort(), ["home", "layout", "menu", "theme", "v"]);
});

test("a theme of one's own goes as colours, never with its name, code or picture", () => {
  const theme = {
    id: "user:SECRET-bob",
    name: "SECRET",
    blurb: "SECRET",
    swatch: ["#000", "#111", "#222"],
    tokens: {
      ...Object.fromEntries(
        [
          "canvas",
          "surface",
          "elevated",
          "raised",
          "ink",
          "ink-muted",
          "ink-subtle",
          "edge",
          "edge-soft",
          "accent",
          "danger",
        ].map((n) => [`--color-${n}`, n === "canvas" ? "#101820" : "#f0f0f0"]),
      ),
      "--SECRET": "url(https://x/SECRET)",
    },
    css: "SECRET",
    js: "SECRET",
    html: "SECRET",
    background: { image: "https://x/SECRET", dim: 0.5 },
  } as unknown as CustomTheme;
  saveCustomTheme(theme);
  const { code } = makeSetup(
    { ...mine, theme: { ...mine.theme, preset: theme.id as never } },
    [],
    all,
  );
  assert.doesNotMatch(inside(code), /secret|https/i);
  const got = readSetup(code);
  assert.ok(got.ok);
  const taken = takeSetup(DEFAULT, got.setup, all, [], 5);
  assert.equal(taken.theme?.tokens["--color-canvas"], "#101820ff");
  assert.deepEqual(
    [taken.theme?.css, taken.theme?.js, taken.theme?.html, taken.theme?.background],
    [undefined, undefined, undefined, undefined],
  );
  assert.equal(taken.patch.theme?.preset, taken.theme?.id);
});

test("only the chosen parts are made, and only the chosen ones are taken", () => {
  const one = makeSetup(mine, [], { theme: true, layout: false, home: false, menu: false });
  assert.deepEqual(Object.keys(JSON.parse(inside(one.code))), ["v", "theme"]);
  const got = readSetup(makeSetup(mine, [], all).code);
  assert.ok(got.ok);
  const { patch } = takeSetup(
    DEFAULT,
    got.setup,
    { theme: false, layout: false, home: true, menu: false },
    [],
    5,
  );
  assert.deepEqual(Object.keys(patch), ["homeRows"]);
  // The theme alone leaves the menu where it is.
  const only = takeSetup(
    DEFAULT,
    got.setup,
    { theme: true, layout: false, home: false, menu: false },
    [],
    5,
  );
  assert.equal(only.patch.theme?.preset, "nord");
  assert.equal(only.patch.theme?.menuPosition, DEFAULT.theme.menuPosition);
});

test("somebody's own lists, sources, names and picture stay when a setup is taken", () => {
  const got = readSetup(makeSetup(mine, [], all).code);
  assert.ok(got.ok);
  const own: Settings = {
    ...DEFAULT,
    theme: { ...DEFAULT.theme, backgroundImage: "data:image/png;base64,AAAA" },
    navCustomization: { order: [], hidden: [], renamed: { movies: "Films" } },
    homeRows: {
      ...DEFAULT.homeRows,
      customSources: [{ id: "a" }] as never,
      listRows: ["x"],
      hidden: ["list-x", "cm-drama"],
      renamed: { "cm-drama": "Mine" },
    },
  };
  const { patch } = takeSetup(own, got.setup, all, [], 5);
  assert.deepEqual(patch.homeRows?.customSources, own.homeRows.customSources);
  assert.deepEqual(patch.homeRows?.listRows, ["x"]);
  assert.deepEqual(patch.homeRows?.renamed, { "cm-drama": "Mine" });
  assert.deepEqual(patch.homeRows?.hidden, ["cm-popular", "list-x"]);
  assert.equal(patch.theme?.backgroundImage, own.theme.backgroundImage);
  assert.deepEqual(patch.navCustomization?.renamed, { movies: "Films" });
});

test("a row of an add-on that is not here yet comes back once it is added", () => {
  const got = readSetup(makeSetup(mine, ADDONS, all).code);
  assert.ok(got.ok);
  const { patch } = takeSetup(DEFAULT, got.setup, all, [], 5);
  assert.ok(patch.homeRows?.order.includes("com.linvo.cinemeta-movie-top"));
});

test("one press goes back to exactly what was there", () => {
  const got = readSetup(makeSetup(mine, ADDONS, all).code);
  assert.ok(got.ok);
  const own: Settings = {
    ...DEFAULT,
    posterScale: 0.8,
    homeRows: { ...DEFAULT.homeRows, order: ["cm-drama"], customSources: [{ id: "a" }] as never },
    navCustomization: { order: ["home"], hidden: ["live"], renamed: { a: "b" } },
  };
  const { patch, before } = takeSetup(own, got.setup, all, [], 5);
  // Through storage, as after a restart.
  saveBefore("p1", before);
  assert.equal(readBefore("p2"), null);
  const kept = readBefore("p1");
  assert.ok(kept);
  const taken = { ...own, ...patch };
  assert.deepEqual({ ...taken, ...goBack(taken, kept, 9) }, own);
  saveBefore("p1", null);
  assert.equal(readBefore("p1"), null);
  assert.equal(isPortable("harbor.setup.before.v1.p1"), false);
});

test("going back keeps a taken Home that was changed since, and what was changed elsewhere", () => {
  const got = readSetup(makeSetup(mine, [], all).code);
  assert.ok(got.ok);
  const own: Settings = { ...DEFAULT, homeRows: { ...DEFAULT.homeRows, order: ["cm-drama"] } };
  const { patch, before } = takeSetup(own, got.setup, { ...all, menu: false }, [], 5);
  const changed: Settings = {
    ...own,
    ...patch,
    uiLanguage: "de",
    posterRadius: 3,
    studioRailRecents: true,
  };
  changed.homeRows = { ...changed.homeRows, order: ["cm-comedy"], listRows: ["new"] };
  const back = { ...changed, ...goBack(changed, before, 9) };
  assert.deepEqual(back.homeRows.order, ["cm-drama"]);
  assert.deepEqual(back.homeRows.listRows, ["new"], "a list added since stays");
  assert.equal(back.keptHomes.length, 1);
  assert.deepEqual(back.keptHomes[0].rows.order, ["cm-comedy"]);
  assert.equal(back.uiLanguage, "de");
  assert.equal(back.studioRailRecents, true, "a part that was not taken is not put back");
});

test("a second setup can be taken back, and then the first", () => {
  const [a, b] = [
    makeSetup(mine, [], all),
    makeSetup({ ...DEFAULT, posterScale: 1.5 }, [], all),
  ].map((x) => {
    const got = readSetup(x.code);
    assert.ok(got.ok);
    return got.setup;
  });
  const one = takeSetup(DEFAULT, a, all, [], 1);
  saveBefore("q", one.before);
  const first = { ...DEFAULT, ...one.patch };
  const two = takeSetup(first, b, all, [], 2);
  saveBefore("q", two.before);
  const second = { ...first, ...two.patch };
  const back = { ...second, ...goBack(second, readBefore("q")!, 3) };
  assert.equal(back.posterScale, 1.3);
  saveBefore("q", null);
  assert.equal({ ...back, ...goBack(back, readBefore("q")!, 4) }.posterScale, DEFAULT.posterScale);
});

test("tiles travel without names or ids", () => {
  const tiled: Settings = {
    ...DEFAULT,
    homeRows: {
      ...DEFAULT.homeRows,
      tilesOn: true,
      tiles: [
        { id: "zz", kind: "banner", size: "full", source: "mix", look: "slim" },
        { id: "yy", kind: "row", size: "half", source: "cm-horror", look: "wide", name: "SECRET" },
        { id: "ww", kind: "row", size: "half", source: "pinned:SECRET" },
        { id: "xx", kind: "page", size: "third", source: "music" },
        { id: "vv", kind: "continue", size: "full" },
      ],
    },
  };
  const made = makeSetup(tiled, [], all);
  assert.equal(made.left, 1);
  assert.doesNotMatch(inside(made.code), /SECRET|zz|yy/);
  const got = readSetup(made.code);
  assert.ok(got.ok);
  const { patch } = takeSetup(DEFAULT, got.setup, all, [], 5);
  assert.equal(patch.homeRows?.tilesOn, true);
  assert.deepEqual(
    patch.homeRows?.tiles?.map(({ id: _, ...tile }) => tile),
    [
      { kind: "banner", size: "full", source: "mix", look: "slim" },
      { kind: "row", size: "half", source: "cm-horror", look: "wide" },
      { kind: "page", size: "third", source: "music" },
      { kind: "continue", size: "full" },
    ],
  );
  // A Home of rows does not throw away the tiles somebody made.
  const rows = readSetup(makeSetup(DEFAULT, [], all).code);
  assert.ok(rows.ok);
  const kept = takeSetup(tiled, rows.setup, all, [], 5).patch.homeRows;
  assert.equal(kept?.tilesOn, false);
  assert.equal(kept?.tiles?.length, 5);
});

test("a hostile link brings in nothing but known values", () => {
  const bad = "https://evil.example/x.js";
  const setup = read({
    v: 1,
    __proto__: { polluted: 1 },
    theme: {
      p: "javascript:alert(1)",
      c: { canvas: `url(${bad})`, surface: "red;}</style><script>" },
      f: 'x"; }',
      css: "body{}",
      js: "alert(1)",
      html: "<script>",
      backgroundImage: bad,
    },
    layout: {
      posterScale: 1e9,
      posterRadius: -5,
      rowCardStyle: "<img>",
      heroFull: "yes",
      tmdbKey: "x",
      theme: { css: "x" },
      cardHoverStyle: "custom",
      rowTitleScale: null,
    },
    home: {
      order: [
        "cm-horror",
        "cm-horror",
        bad,
        5,
        null,
        { a: 1 },
        "list-x",
        "addon:a:b",
        "addon:a:movie:../../x",
        "constructor",
        "__proto__",
      ],
      hidden: "all",
      hero: bad,
      tiles: [
        { kind: "page", source: bad },
        { kind: "row", source: "cm-horror", name: "<b>" },
        5,
        null,
      ],
      customSources: [{ id: bad }],
      renamed: { a: bad },
    },
    menu: {
      order: ["settings", "home", "evil", "home"],
      hidden: ["settings", "home", "movies"],
      position: "middle",
      bar: "none",
      style: "x",
      buttons: ["all"],
      recents: 1,
    },
    keys: { tmdb: "x" },
  });
  const text = JSON.stringify(setup);
  assert.doesNotMatch(text, /evil|script|alert|<|css|tmdbKey|\.\.|constructor|proto/);
  const own = { ...DEFAULT, tmdbKey: "mine" };
  const taken = takeSetup(own, setup, all, [], 5);
  const now = { ...own, ...taken.patch };
  assert.equal(now.tmdbKey, "mine");
  assert.equal(
    now.theme.preset,
    DEFAULT.theme.preset,
    "a theme without sound values changes nothing",
  );
  assert.deepEqual(now.homeRows.order, ["cm-horror"]);
  assert.deepEqual(
    now.navCustomization.hidden,
    ["movies"],
    "Settings and Home always stay in the menu",
  );
  assert.deepEqual(
    [now.posterScale, now.posterRadius, now.rowCardStyle, now.heroFull],
    [DEFAULT.posterScale, DEFAULT.posterRadius, DEFAULT.rowCardStyle, DEFAULT.heroFull],
  );
  assert.equal(({} as { polluted?: number }).polluted, undefined);
  for (const key of Object.keys(taken.patch))
    assert.ok(
      [
        "theme",
        "homeRows",
        "navCustomization",
        "studioMenuStyle",
        "studioRailHidden",
        "studioRailRecents",
      ].includes(key) || typeof DEFAULT[key as keyof Settings] !== "object",
      key,
    );
});

test("too big, cut, wrong and empty links are turned down", () => {
  const why = (text: string) => {
    const got = readSetup(text);
    return got.ok ? "ok" : got.why;
  };
  const { code, link } = makeSetup(mine, ADDONS, all);
  assert.equal(why(link.slice(0, -30)), "broken");
  assert.equal(why("harbor://setup/"), "broken");
  assert.equal(why("https://example.com/manifest.json"), "broken");
  assert.equal(why("harbor://together?code=ABCD-EFGH"), "broken");
  assert.equal(why("   "), "broken");
  assert.equal(why(`1${"A".repeat(200_000)}`), "broken");
  const start = Date.now();
  assert.equal(why(pack("0".repeat(80_000_000))), "broken", "a small code that opens into 80 MB");
  assert.ok(Date.now() - start < 6000);
  assert.equal(why(pack("[".repeat(50_000))), "broken");
  for (const value of [null, 5, [], "x", {}, { v: 1 }, { v: 1, home: 5 }, { v: "1", home: {} }])
    assert.equal(why(pack(JSON.stringify(value))), "broken", JSON.stringify(value));
  assert.equal(why(code), "ok");
});

test("newer and older versions", () => {
  // Newer, but this version can still read it.
  const newer = read({
    v: 4,
    home: { order: ["cm-horror", "cm-next-year"], glow: 1 },
    sounds: { a: 1 },
  });
  assert.equal(newer.newer, true);
  assert.deepEqual(newer.home?.order, ["cm-horror"]);
  // Newer, and it says that this version can't.
  const got = readSetup(pack({ v: 9, min: 9, home: { order: [] } }));
  assert.deepEqual(got, { ok: false, why: "newer" });
  assert.deepEqual(readSetup(`2${"abcd".repeat(20)}`), { ok: false, why: "newer" });
  // Only parts this version has never heard of.
  assert.deepEqual(readSetup(pack({ v: 4, sounds: {} })), { ok: false, why: "newer" });
  // Older, with less in it: what is missing is not touched.
  const older = read({ v: 1, home: { order: ["cm-horror"] } });
  assert.equal(older.newer, false);
  assert.deepEqual(Object.keys(takeSetup(DEFAULT, older, all, [], 5).patch), ["homeRows"]);
  // A built-in theme this version doesn't have is still shown in its colours.
  const c =
    "#101820ff #182028ff #202830ff #283038ff #ffffffff #ccccccff #aaaaaaff #ffffff20 #ffffff10 #ff8800ff #ff0000ff";
  const theme = takeSetup(
    DEFAULT,
    read({ v: 1, theme: { p: "next-year", c, f: "inter" } }),
    all,
    [],
    5,
  );
  assert.equal(theme.theme?.tokens["--color-accent"], "#ff8800ff");
  // One it does have is this version's own, whatever colours the link claims.
  const known = takeSetup(DEFAULT, read({ v: 1, theme: { p: "nord", c, f: "inter" } }), all, [], 5);
  assert.deepEqual([known.theme, known.patch.theme?.preset], [null, "nord"]);
  // Text nobody could read is made readable.
  const dark = takeSetup(
    DEFAULT,
    read({ v: 1, theme: { p: "x", c: c.replace("#ffffffff", "#101820ff"), f: "inter" } }),
    all,
    [],
    5,
  );
  assert.notEqual(dark.theme?.tokens["--color-ink"], "#101820ff");
});

test("thousands of rows stay within the limits", () => {
  const big = addon(
    "https://v3-cinemeta.strem.io/manifest.json",
    "com.big",
    ...Array.from({ length: 5000 }, (_, i) => catalog("movie", `c${i}`)),
  );
  const order = Array.from({ length: 5000 }, (_, i) => `com.big-movie-c${i}`);
  const { code } = makeSetup(
    { ...DEFAULT, homeRows: { ...DEFAULT.homeRows, order, hidden: order } },
    [big],
    all,
  );
  const got = readSetup(code);
  assert.ok(got.ok);
  assert.ok(got.setup.home!.order.length > 100 && got.setup.home!.order.length <= 300);
  const usual = makeSetup(
    { ...mine, homeRows: { ...mine.homeRows, order: [...ROW_KEYS].slice(0, 60) } },
    ADDONS,
    all,
  );
  assert.ok(
    usual.link.length < 2000,
    `${usual.link.length}: Chrome on Windows opens links of up to 2048`,
  );
});

test("taking a theme twice leaves one theme, and going back never throws one away", () => {
  const c =
    "#223344ff #182028ff #202830ff #283038ff #ffffffff #ccccccff #aaaaaaff #ffffff20 #ffffff10 #ff8800ff #ff0000ff";
  const setup = read({ v: 1, theme: { p: "custom", c, f: "inter" } });
  const one = takeSetup(DEFAULT, setup, all, [], 5);
  assert.equal(one.theme?.id, takeSetup(DEFAULT, setup, all, [], 99).theme?.id);
  saveCustomTheme(one.theme!);
  const now = { ...DEFAULT, ...one.patch };
  assert.equal(goBack(now, one.before, 9).theme?.preset, DEFAULT.theme.preset);
  assert.ok(getCustomThemes().some((theme) => theme.id === one.theme!.id));
});

test("a theme named after something every object has is no theme", () => {
  for (const p of ["constructor", "toString", "valueOf"]) {
    const got = readSetup(pack({ v: 1, theme: { p }, menu: { own: true } }));
    assert.ok(got.ok);
    const { patch } = takeSetup(DEFAULT, got.setup, all, [], 5);
    assert.equal(patch.theme?.preset, DEFAULT.theme.preset, p);
  }
});

test("a row that sync kept for an add-on that is not here stays here", () => {
  const key = "addon:org.private-nas-bob:movie:SECRET_dads-files";
  const rows = { ...DEFAULT.homeRows, order: ["cm-horror", key], hidden: [key], heroSource: key };
  const { code, left } = makeSetup({ ...DEFAULT, homeRows: rows }, ADDONS, all);
  assert.doesNotMatch(inside(code), /SECRET|private/);
  assert.equal(left, 1);
});

test("a row the setup shows is not left hidden", () => {
  const got = readSetup(makeSetup(mine, ADDONS, all).code);
  assert.ok(got.ok);
  const hidden = ["com.linvo.cinemeta-movie-top", "list-x"];
  const own = { ...DEFAULT, homeRows: { ...DEFAULT.homeRows, hidden } };
  const { homeRows } = takeSetup(own, got.setup, all, [OPEN], 5).patch;
  assert.ok(homeRows?.order.includes("com.linvo.cinemeta-movie-top"));
  assert.deepEqual(homeRows?.hidden, ["cm-popular", "list-x"]);
});

test("a public list is read with the same care", () => {
  const { code } = makeSetup(mine, [], all);
  const list = readSetupList({
    v: 1,
    setups: [
      { title: " Cosy ", code },
      { title: "<b>\u0000x", code },
      { title: "No code" },
      { title: "Bad", code: "x" },
      5,
      { code },
    ],
  });
  assert.deepEqual(
    list.map((one) => one.title),
    ["Cosy", "<b>x"],
  );
  assert.deepEqual(readSetupList("nonsense"), []);
  assert.equal(
    readSetupList({ setups: Array.from({ length: 900 }, () => ({ title: "a", code })) }).length,
    60,
  );
});
