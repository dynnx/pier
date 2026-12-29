// Nothing of a torrent leaves as search words, neither its hash nor its name (BUG 816).
import assert from "node:assert/strict";
import test from "node:test";
import { act, mount, twoPeople, wait } from "./helpers/two-people.tsx";

/** Everything that would have left the computer. */
let sent: string[] = [];
globalThis.fetch = window.fetch = (async (input: unknown, init?: RequestInit) => {
  const url = typeof input === "string" ? input : input instanceof Request ? input.url : `${input}`;
  sent.push(`${url} ${String(init?.body ?? "")}`);
  if (!url.includes("wyzie")) return Response.json({});
  return Response.json([
    { id: 1, url: "https://subs.example/1", language: "en", release: "Hit.One" },
  ]);
}) as typeof fetch;
Object.assign(window, {
  __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener() {} },
  __TAURI_INTERNALS__: {
    metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
    transformCallback: () => 1,
    invoke: async (name: string, args: unknown) => {
      if (args) sent.push(`${name} ${JSON.stringify(args)}`);
      return null;
    },
  },
});

const { isPastedLink, isTorrentWords, staysHere } = await import("../src/lib/torrent/magnet.ts");
const search = await import("../src/lib/search.ts");
const addons = await import("../src/lib/search-addons.ts");
const { searchSportsEvents } = await import("../src/lib/sports/search-events.ts");
const { anilistCharacterSearch } = await import("../src/lib/anilist/character.ts");
const { searchEBooks } = await import("../src/lib/ebook/api.ts");
const ebooks = await import("../src/lib/ebook/providers.ts");
const { searchStoreBooks } = await import("../src/lib/ebook/borrow-or-buy.ts");
const manga = await import("../src/lib/manga/api.ts");
const { searchCatalogue } = await import("../src/lib/manga/search-catalogue.ts");
const { searchTyped } = await import("../src/lib/music/catalog.ts");
const { searchMusicVideoPage } = await import("../src/lib/music/video-pages.ts");
const games = await import("../src/lib/games/catalog.ts");
const { searchFavorites } = await import("../src/lib/providers/favorites-types.ts");
const { tmdbSearchCollections } = await import("../src/lib/providers/tmdb/tmdb-collection.ts");
const { aiSuggest } = await import("../src/lib/ai-search.ts");
const { liveWebContext } = await import("../src/lib/live-web.ts");
const { searchUsers } = await import("../src/lib/social/user-search.ts");
const { searchSubtitles } = await import("../src/lib/subtitles/search.ts");
const { searchTitleCandidates } = await import("../src/lib/subtitles/title-search.ts");
const { rememberSearch, recentSearches } = await import("../src/lib/search-recent.ts");
const music = await import("../src/lib/music/search-history.ts");
const gameSearches = await import("../src/lib/games/search-history.ts");
const { MagnetCard } = await import("../src/components/search/magnet-card.tsx");
const { ViewProvider } = await import("../src/lib/view.tsx");
const { AuthProvider } = await import("../src/lib/auth.tsx");
const { TogetherProvider } = await import("../src/lib/together/provider.tsx");

const { ContextMenuProvider } = await import("../src/lib/context-menu.tsx");
const { SearchSection } = await import("../src/components/player/subtitle-menu/search-section.tsx");
const { publishSubtitleContext } =
  await import("../src/components/player/subtitle-menu/subtitle-context-store.ts");
const { BpSubtitleFind } = await import("../src/views/big-picture/player/bp-subtitle-find.tsx");

const HASH = "0123456789abcdef".repeat(3).slice(0, 40);
const MAGNET = `magnet:?xt=urn:btih:${HASH}&dn=Paper.Boats.2019.1080p&tr=udp%3A%2F%2Ftracker.example`;
const TORRENTS = [
  MAGNET,
  `look ${MAGNET}`,
  encodeURIComponent(MAGNET),
  "magnet:?dn=Paper.Boats",
  "xt=urn:btih:01",
  "&dn=Paper.Boats.2019",
  HASH,
  HASH.toUpperCase(),
  HASH.slice(0, 20),
  HASH.match(/.{4}/g)!.join(" "),
  "https://files.example/Paper.Boats.torrent",
  "files.example/Paper.Boats.torrent?key=paper",
  `${HASH} Paper Boats`,
  "MFRGG2LTMVRGG33NNV4XG5DJ",
  "MFRGG2LTMVRGG33NNV4XG5DJMFRGG2LT",
];
/** Addresses of a video, which can hold a key. */
const LINKS = [
  "https://films.example/Paper.Boats.mkv?key=paper",
  "https://films.example/watch/paper",
  "http://films.example/paper",
  "rtsp://films.example/paper",
  "films.example/a/paper",
  "films.example/Paper.Boats.mkv",
  "look https://films.example/paper",
  "https%3A%2F%2Ffilms.example%2Fpaper",
  "Films.example/a/paper?key=paper",
  "Films.example/a/paper",
  "Films.example/Paper.Boats.mkv?key=paper",
  "FILMS.EXAMPLE/A/PAPER?KEY=PAPER",
  "films.example?key=paper",
  "look Films.example/a/paper?key=paper",
  "look films.example/a/paper.mkv",
];
const KEY = "paperMADEUPKEY7QXW";
/** At home or behind a password: these can hold the key of somebody's own streaming server. */
const HOME = [
  `192.168.1.5:11470/${KEY}`,
  `192.168.1.5/${KEY}`,
  "192.168.1.5:11470",
  `192.168.1.5:11470?k=${KEY}`,
  `192.168.1.5:11470/#${KEY}`,
  "192.168.1.5:8096/paper.mkv",
  `[fd00::5]:11470/${KEY}`,
  `[FE80::1%25en0]:11470/${KEY}`,
  `localhost:11470/${KEY}`,
  `Localhost:11470/${KEY}`,
  "localhost:8096/paper.mkv",
  `my-mac.local:11470/${KEY}`,
  `My-Mac.local/${KEY}`,
  `Nas:11470/${KEY}`,
  `me:${KEY}@192.168.1.5:11470`,
  `me:${KEY}@home.example`,
  `http:/192.168.1.5:11470/${KEY}`,
  `http://192.168.1.5:11470/${KEY}`,
  `http%3A%2F%2F192.168.1.5%3A11470%2F${KEY}`,
  `home.example:11470/${KEY}`,
  `look 192.168.1.5:11470/${KEY}`,
  ` 192.168.1.5:11470/${KEY}\n`,
];
/** Words that look a little like one, and pages everybody can open. */
const ORDINARY = [
  "christopherjones23",
  "beef2024",
  "missionimpossible7",
  "facade2",
  "deadbeef2024",
  "id:a1c7c817-4e59-43b7-9365-09675a149a6f",
  "ac/dc",
  "24/7",
  "Fate/stay night",
  "Mr. Robot",
  "Se7en",
  "x-men 97",
  "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
  "https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC",
  "https://www.youtube.com/@some.name",
  ...["9/11", "Face/Off", "2:22", "S.W.A.T.", "11.22.63", "Dr.No/Dr.Who", "Mr.Robot:2019"],
  ...["11.22.63/2016", "Space:1999/1975", "Season:2019/2020", "Re:Zero", "3:10 to Yuma", "[REC]"],
  ...["V/H/S/94", "The Local", "Localhost", "Local.Hero", "Love@First.Sight", "What.If...?"],
  ...[".hack//SIGN", "Mr.Robot/Dexter", "100% Wolf", "50%2F50"],
];

test("a torrent is known by any part of it, and other words are not taken for one", () => {
  for (const words of TORRENTS) assert.equal(isTorrentWords(words), true, words);
  for (const words of [
    "",
    "Dune",
    "magnet",
    "2001: A Space Odyssey",
    "Paper Boats 2019 1080p",
    "Terminator2",
    "Ghostbusters2",
    "12345678901",
    "9780306406157",
    "Defaced decade",
    "supercalifragilisticexpialidocious",
    "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
    "日本 2",
  ])
    assert.equal(isTorrentWords(words), false, words);
  for (const words of ORDINARY) assert.equal(isPastedLink(words), false, words);
  for (const words of [...LINKS, ...HOME]) assert.equal(isPastedLink(words), true, words);
  for (const words of HOME) assert.equal(staysHere(words), true, words);
});

const addon = {
  transportUrl: "https://addon.example/manifest.json",
  manifest: {
    id: "one",
    name: "One",
    version: "1",
    catalogs: [{ type: "movie", id: "top", extra: [{ name: "search" }] }],
  },
} as never;
const LOOKS: Record<string, (words: string) => unknown> = {
  TMDB: (words) => search.searchAll("key", words),
  Cinemeta: (words) => search.searchCinemeta(words),
  anime: (words) => search.searchAnime(words),
  "add-ons": (words) => addons.searchAddonCatalogs([addon], words),
  "rows of add-ons": (words) => addons.searchAddonGroups([addon], words),
  sports: (words) => searchSportsEvents(words),
  characters: (words) => anilistCharacterSearch(words),
  books: (words) => searchEBooks(words),
  "book page": (words) => ebooks.loadSourceEBookPage(words),
  "book sources": (words) => ebooks.searchSourceEBookCatalog(words),
  "book shops": (words) => searchStoreBooks(words, "US"),
  manga: (words) => manga.searchManga(words),
  "manga everywhere": (words) => manga.searchMangaEverywhere(words),
  "manga page": (words) => manga.searchMangaStream(words, 0, undefined, () => {}),
  "manga catalogue": (words) => searchCatalogue(words, () => {}),
  music: (words) => searchTyped(words),
  "music from one source": (words) => searchTyped(words, 5, "one"),
  "music videos": (words) => searchMusicVideoPage(words, false),
  games: (words) => games.searchGames(words),
  "game suggestions": (words) => games.loadGameSearchSuggestions(words),
  "Steam shop": (words) => games.loadSteamStoreSearch(words, "US"),
  "favourite books": (words) => searchFavorites("book", words),
  collections: (words) => tmdbSearchCollections("key", words),
  "AI suggestions": (words) => aiSuggest("key", "model", true, words),
  "web search": (words) => liveWebContext(words, { aiWebSource: "jina", jinaKey: "k" } as never),
  people: (words) => searchUsers(words),
  subtitles: (words) => searchTitleCandidates(words),
};

for (const [what, look] of Object.entries(LOOKS))
  test(`the search for ${what} is not given a torrent`, async () => {
    const tried = async (words: string) => {
      sent = [];
      void Promise.resolve(look(words)).catch(() => {});
      await wait(40);
      return sent.filter((one) => /paper|012345678|mfrgg/i.test(one));
    };
    // Manga extensions look a page up by its address, so there only torrents and what is at
    // home are held back.
    for (const words of [...TORRENTS, ...HOME, ...(what.startsWith("manga") ? [] : LINKS)])
      assert.deepEqual(await tried(words), [], words);
  });

test("words with letters and digits are still looked for", async () => {
  for (const [what, words] of [
    ["people", "christopherjones23"],
    ["people", "beef2024"],
    ["Cinemeta", "missionimpossible7"],
  ]) {
    sent = [];
    void Promise.resolve(LOOKS[what](words)).catch(() => {});
    await wait(40);
    assert.ok(
      sent.some((one) => one.includes(words)),
      `${what}: ${words}`,
    );
  }
});

test("subtitles for a pasted magnet are looked for only when somebody asks, and by name", async () => {
  const subs = {
    transportUrl: "https://subs.example/manifest.json",
    manifest: {
      id: "subs",
      name: "Subs",
      version: "1",
      resources: ["subtitles"],
      types: ["movie"],
    },
  } as never;
  const extra = { userAgent: "Pier", netAllowed: true, enabled: {} };
  const looked = async (query: object, byHand?: boolean) => {
    sent = [];
    await Promise.race([
      searchSubtitles({ type: "movie", ...query }, {
        byHand,
        addons: [subs],
        preferredLangs: ["en"],
        wyzieApiKey: "k",
        providers: { wyzie: true },
        extra,
      } as never),
      // Not wait(): a wait nobody waits for would still run in the next test.
      new Promise((done) => setTimeout(done, 400)),
    ]);
    return sent;
  };
  const torrent = {
    stremioId: `magnet:${HASH}`,
    candidateIds: [`magnet:${HASH}`],
    title: "Paper Boats",
    filename: "Paper.Boats.2019.1080p.mkv",
  };
  assert.deepEqual(await looked(torrent), []);
  const asked = await looked({ ...torrent, imdbId: "tt0000001" }, true);
  assert.ok(asked.length > 0, "nothing was asked for a film that is known");
  assert.deepEqual(
    asked.filter((one) => /012345678|Paper\.Boats/.test(one)),
    [],
  );
  const link = "url:https://films.example/a.mkv?key=paper";
  const linked = await looked({ stremioId: link, candidateIds: [link], imdbId: "tt0000001" });
  assert.ok(linked.length > 0);
  assert.deepEqual(
    linked.filter((one) => /films\.example/.test(decodeURIComponent(one))),
    [],
  );
});

test("a pasted magnet's name is looked up nowhere", async () => {
  twoPeople("Pier");
  sent = [];
  const close = await mount(
    <AuthProvider>
      <TogetherProvider>
        <ViewProvider>
          <MagnetCard raw={MAGNET} onClose={() => {}} />
        </ViewProvider>
      </TogetherProvider>
    </AuthProvider>,
  );
  try {
    await wait(300);
    assert.match(document.body.textContent ?? "", /Paper Boats · 2019 · 1080p/);
    assert.deepEqual(
      sent.filter((one) => /paper|012345678/i.test(one)),
      [],
    );
  } finally {
    await close();
  }
});

test("no list of searches keeps a torrent", () => {
  twoPeople("Pier");
  for (const words of [...TORRENTS, ...HOME, ...LINKS]) {
    rememberSearch(words);
    music.rememberMusicSearch(words, null);
    assert.deepEqual(gameSearches.rememberGameSearch([], { query: words, ai: false }), []);
  }
  assert.deepEqual(recentSearches(), []);
  assert.deepEqual(music.musicSearches(), []);
  assert.deepEqual(rememberSearch("Dune"), ["Dune"]);
});

const nothing = () => {};
const panels = {
  desktop: (
    <SearchSection
      {...({
        tracks: [],
        selectedId: null,
        delaySec: 0,
        onSelect: nothing,
        onDelay: nothing,
        onAddSubtitle: nothing,
        metaImdbId: null,
        metaTitle: "Paper Boats",
        season: 1,
        episode: 1,
      } as never)}
    />
  ),
  TV: (
    <BpSubtitleFind
      {...({
        home: { imdbId: "", type: "series", title: "Paper Boats", season: 1, episode: 1 },
        metaTitle: "Paper Boats",
        stremioId: `magnet:${HASH}`,
        candidateIds: [],
        hideHI: false,
        forcedOnly: false,
        onToggleHideHI: nothing,
        onToggleForcedOnly: nothing,
        onAddSubtitle: nothing,
      } as never)}
    />
  ),
};
for (const [where, panel] of Object.entries(panels))
  test(`the ${where} subtitle panel asks for a torrent's name after Search, then for its episodes`, async () => {
    twoPeople("Pier", { wyzieApiKey: "k", subProvidersEnabled: { wyzie: true } });
    publishSubtitleContext({
      stremioId: `magnet:${HASH}`,
      candidateIds: [],
      searchSeason: 1,
      searchEpisode: 1,
    } as never);
    sent = [];
    const close = await mount(
      <AuthProvider>
        <ContextMenuProvider>{panel}</ContextMenuProvider>
      </AuthProvider>,
    );
    const named = () => sent.filter((one) => /paper/i.test(one));
    const asked = (episode: number) =>
      sent.filter((one) => /wyzie/.test(one) && one.includes(`episode=${episode}`)).length;
    const press = (name: RegExp) =>
      act(async () =>
        [...document.querySelectorAll("button")]
          .find((one) => name.test(`${one.getAttribute("aria-label")} ${one.textContent}`))!
          .click(),
      );
    try {
      await wait(500);
      assert.deepEqual(named(), [], "the name went out by itself");
      if (where === "desktop") {
        const field = document.querySelector("input")!;
        await act(async () => {
          Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!.call(
            field,
            "Paper Boats S01E02",
          );
          field.dispatchEvent(new window.Event("input", { bubbles: true }));
        });
        await act(async () =>
          field.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true })),
        );
        await wait(800);
        assert.ok(asked(2) > 0, "the episode was not looked for");
        // The panel looks once more by itself when its title changes, and must not empty the list.
        assert.doesNotMatch(document.body.textContent ?? "", /No subtitles found/);
        assert.match(document.body.innerHTML, /Hit\.One/);
      } else {
        await press(/^\S* ?Search$/);
        await wait(300);
        assert.equal(asked(1), 1);
        await press(/Episode.*(\+|next|more|up)|increase.*episode/i);
        await wait(300);
        assert.equal(asked(2), 1);
      }
      assert.deepEqual(
        sent.filter((one) => one.includes("012345678")),
        [],
      );
    } finally {
      publishSubtitleContext(null);
      await close();
    }
  });
