import assert from "node:assert/strict";
import test, { afterEach, beforeEach } from "node:test";
import { act } from "./helpers/picker-dom";

const { createRoot } = await import("react-dom/client");
const { fetchGameSource, inspectGameSource } = await import("../src/lib/games/source-fetch");
const { sourceArtworkSite } = await import("../src/lib/games/source-artwork");
const { RECOMMENDED_GAMES } = await import("../src/lib/games/recommended-games");
const {
  RECOMMENDED_PAGES,
  RECOMMENDED_SOURCES,
  isRecommendedSource,
  recommendedManifest,
  recommendedNeedsRefresh,
} = await import("../src/lib/games/recommended-sources");
const { parseStoredSourceManifest, sourceFilename, sourceMatch, sourceUrl } = await import(
  "../src/lib/games/sources"
);
const { GameSourceRecommended } = await import("../src/views/games/game-source-recommended");
const { default: en } = await import("../src/lib/i18n/locales/en");

const manifest = (url: string) => {
  const found = recommendedManifest(url);
  assert.ok(found, url);
  return found;
};
// The makers' own addresses. A new one has to be looked at by a person first.
const OFFICIAL = new Set([
  "releases.wildfiregames.com",
  "downloads.sourceforge.net/project/wesnoth",
  "cdn.openttd.org",
  "dl.xonotic.org",
  "www.bay12games.com",
  "github.com/Warzone2100/warzone2100",
  "github.com/widelands/widelands",
  "github.com/freeorion/freeorion",
  "github.com/supertuxkart/stk-code",
  "github.com/SuperTux/supertux",
  "github.com/luanti-org/luanti",
  "github.com/veloren/airshipper",
  "github.com/endless-sky/endless-sky",
  "github.com/naev/naev",
  "github.com/00-Evan/shattered-pixel-dungeon",
  "github.com/crawl/crawl",
  "github.com/BrogueCE/BrogueCE",
  "github.com/CleverRaven/Cataclysm-DDA",
  "github.com/Aleph-One-Marathon/alephone",
]);

test("every recommended download is a fixed https file from its maker, with size, version, license and checksum", () => {
  const ids = new Set<string>();
  for (const game of RECOMMENDED_GAMES) {
    assert.ok(!ids.has(game.id), game.id);
    ids.add(game.id);
    assert.ok(game.version && game.license && game.page.startsWith("https://"), game.id);
    assert.ok(game.windows.length, game.id);
    for (const file of [...game.windows, ...game.mac]) {
      const url = new URL(file.url);
      const [, owner, name] = url.pathname.split("/");
      assert.equal(url.protocol, "https:");
      assert.ok(OFFICIAL.has(url.host) || OFFICIAL.has(`${url.host}/${owner}/${name}`), file.url);
      assert.match(file.sha256, /^[a-f\d]{64}$/);
      assert.ok(file.bytes > 1_000_000, file.url);
      assert.match(url.pathname, /\.(zip|exe|msi|dmg)$/);
    }
  }
});

test("each list is a normal source: nothing skipped, direct files, and it survives being saved", () => {
  const titles = new Set<string>();
  for (const list of RECOMMENDED_SOURCES) {
    const catalog = manifest(list.url);
    assert.equal(sourceUrl(list.url), list.url);
    assert.equal(catalog.skipped, 0);
    assert.deepEqual([...new Set(catalog.entries.map((entry) => entry.title))], list.games);
    for (const entry of catalog.entries) {
      titles.add(entry.title);
      assert.ok(entry.license && entry.version && entry.size && entry.date, entry.id);
      for (const file of entry.files) {
        assert.equal(file.kind, "direct");
        assert.match(sourceFilename(file), /\.(zip|exe|msi|dmg)$/);
      }
    }
    assert.deepEqual(
      parseStoredSourceManifest(JSON.parse(JSON.stringify(catalog))).entries,
      catalog.entries,
    );
  }
  assert.equal(titles.size, RECOMMENDED_GAMES.length);
});

test("the paid Dwarf Fortress and the new Marathon don't get the free old game's download", () => {
  const entries = RECOMMENDED_SOURCES.flatMap((list) => manifest(list.url).entries);
  const found = (name: string) =>
    entries.filter((entry) => sourceMatch(entry, { name, platforms: ["PC (Microsoft Windows)"] }));
  assert.equal(found("Dwarf Fortress").length, 0);
  assert.equal(found("Marathon").length, 0);
  assert.equal(found("Xonotic").length, 1);
});

test("reading or checking a list asks no server, for its picture neither", async () => {
  const before = globalThis.fetch;
  globalThis.fetch = () => assert.fail("asked a server");
  try {
    const { url } = RECOMMENDED_SOURCES[0];
    const signal = new AbortController().signal;
    assert.deepEqual(await fetchGameSource(url, signal), manifest(url));
    const checked = await inspectGameSource(url, signal);
    assert.equal(checked.kind === "catalog" && checked.url, url);
    assert.equal(sourceArtworkSite(url), undefined);
    assert.equal(sourceArtworkSite("https://own.example/list.json"), "https://own.example/");
  } finally {
    globalThis.fetch = before;
  }
});

test("a list from an older app is read again once, the user's own sources are not", () => {
  const source = (url: string, checkedAt: number, enabled = true) => ({
    ...manifest(RECOMMENDED_SOURCES[0].url),
    id: "one",
    url,
    enabled,
    checkedAt,
  });
  const { url } = RECOMMENDED_SOURCES[0];
  assert.equal(recommendedNeedsRefresh(source(url, 1)), true);
  assert.equal(recommendedNeedsRefresh(source(url, 1, false)), false);
  assert.equal(recommendedNeedsRefresh(source(url, Date.parse("2027-01-01"))), false);
  assert.equal(recommendedNeedsRefresh(source("https://own.example/list.json", 1)), false);
  assert.equal(isRecommendedSource("https://pier.invalid.example/recommended/strategy"), false);
});

let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  localStorage.clear();
  root = createRoot(document.getElementById("root")!);
});
afterEach(() => act(() => root.unmount()));
const show = (sources: any) => act(() => root.render(<GameSourceRecommended sources={sources} />));
const rows = () => [...document.querySelectorAll<HTMLElement>("[data-recommended]")];

test("the page part shows name, line and number of games; Add adds once and then says Added", async () => {
  const added: string[] = [];
  const own = { id: "own", url: "https://own.example/list.json" };
  const sources = {
    sources: [own],
    add: async (url: string, catalog: { entries: unknown[] }) => {
      assert.ok(catalog.entries.length);
      added.push(url);
      return true;
    },
  };
  await show(sources);
  assert.equal(rows().length, RECOMMENDED_SOURCES.length);
  const [first] = rows();
  assert.match(first.textContent!, /Open-source strategy.*6 games · 0 A\.D\./);
  const press = () => act(async () => rows()[0].querySelector("button")!.click());
  await press();
  assert.deepEqual(added, [RECOMMENDED_SOURCES[0].url]);
  await show({ ...sources, sources: [own, { id: "new", url: added[0] }] });
  assert.match(rows()[0].querySelector("button")!.textContent!, /^Added$/);
  await press();
  assert.equal(added.length, 1);
  await show(sources);
  assert.match(rows()[0].querySelector("button")!.textContent!, /^Add$/);
  for (const page of RECOMMENDED_PAGES)
    assert.ok(document.querySelector(`[aria-label="Open ${page.name}"]`), page.name);
  for (const list of RECOMMENDED_SOURCES) assert.ok((en as Record<string, string>)[list.note]);
});

test("a child's profile is offered nothing", async () => {
  localStorage.setItem(
    "harbor.profiles.v1",
    JSON.stringify({ activeId: "k", profiles: [{ id: "p", isPrimary: true }, { id: "k", kid: {} }] }),
  );
  await show({ sources: [], add: async () => true });
  assert.equal(document.getElementById("root")!.textContent, "");
});
