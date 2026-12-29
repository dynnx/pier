// While a child's profile is open, adult content is hidden and nothing marked 18+ is asked for
// sources, whatever is saved (BUG 970, BUG 971).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { act, chosen, mount, now, open, twoPeople, wait } from "./helpers/two-people.tsx";
import "./_indexeddb-stub.ts";

const { SettingsProfileBridge } = await import("../src/lib/settings-profile-bridge.tsx");
const { ProfileIdentitySync } = await import("../src/lib/profile-identity-sync.tsx");
const { ViewProvider } = await import("../src/lib/view.tsx");
const { AuthProvider } = await import("../src/lib/auth.tsx");
const { TogetherProvider } = await import("../src/lib/together/provider.tsx");
const { adultContentHidden } = await import("../src/lib/addons-store/adult-filter.ts");
const { clearAddonStreamCache, fetchAddonStreams } = await import("../src/lib/streams/addons.ts");
const { runPipeline } = await import("../src/lib/streams/pipeline.ts");
const { pluginAddons, runnableStreamPlugins } = await import("../src/lib/streams/plugins/index.ts");
const { loadInstalledStreamPlugins, saveStreamPlugin } =
  await import("../src/lib/streams/plugins/store.ts");
const { settingsLine } = await import("../src/lib/cloud/settings-lines.ts");
const { DEFAULT } = await import("../src/lib/settings/defaults.ts");
const { MIRROR_KEY, SHARED_KEY } = await import("../src/lib/settings/profile-store.ts");
const { emptyBook, look, merge } = await import("../src/lib/tv-link/sync.ts");

const HIDE = { anime: false, liveTv: false, manga: false, sports: false };
const ALLOWED = { hideContent: { ...HIDE, adult: false } };
const KID = { age: 7, curfewMinutes: null, parentPinHash: null };
const addon = (id: string, name: string, adult = false) => ({
  transportUrl: `https://${id}.example/manifest.json`,
  manifest: {
    id,
    name,
    version: "1.0.0",
    resources: ["stream"],
    types: ["movie"],
    idPrefixes: ["tt"],
    catalogs: [],
    ...(adult && { behaviorHints: { adult: true } }),
  },
});
const ADDONS = [
  addon("films", "Films"),
  addon("marked", "Quiet Name", true),
  addon("named", "XXX Clips"),
] as never[];
const EVERYTHING = ["films", "marked", "named"];
const REQUEST = { type: "movie", ids: ["tt0480249"] };

const plugin = (id: string, nsfw: boolean) => ({
  id,
  entryId: id,
  repoUrl: "https://repo.example/list.json",
  repoName: "Repo",
  name: id,
  version: "1",
  format: "provider-script",
  code: "",
  hash: id,
  native: null,
  lang: [],
  types: ["movie"],
  idPrefixes: ["tt"],
  hosts: [],
  learnedHosts: [],
  limitHosts: false,
  settings: false,
  nsfw,
  enabled: true,
  repoDisabled: false,
  verified: true,
  incompatible: null,
  installedAt: 1,
  updatedAt: 1,
  previous: null,
  settingsValues: {},
  secretKeys: [],
  autoPaused: false,
  failures: 0,
  listed: true,
  filesChanged: false,
  updateVersion: null,
});
await loadInstalledStreamPlugins();
await saveStreamPlugin(plugin("plain", false) as never);
await saveStreamPlugin(plugin("grown", true) as never);

let hits: string[] = [];
globalThis.fetch = window.fetch = async (input: RequestInfo | URL) => {
  const host = new URL(String(input instanceof Request ? input.url : input)).hostname;
  hits.push(host.replace(".example", ""));
  return Response.json({ streams: [{ name: "1080p", url: `https://${host}/film.mp4` }] });
};
/** Who is asked for a film: by the picker, ahead of time, by its own list, and by autoplay. */
async function asked(): Promise<Record<string, string[]>> {
  const out: Record<string, string[]> = {};
  const note = async (how: string, work: () => Promise<unknown>) => {
    clearAddonStreamCache();
    hits = [];
    await work();
    out[how] = [...new Set(hits)].filter((one) => EVERYTHING.includes(one)).sort();
  };
  const go = (forced?: { base: string; id: string }[], ahead = false) =>
    fetchAddonStreams(
      ADDONS,
      REQUEST,
      new AbortController().signal,
      undefined,
      undefined,
      undefined,
      undefined,
      forced,
      ahead,
    );
  await note("picker", () => go());
  await note("ahead", () => go(undefined, true));
  await note("own list", () => go([{ base: "https://marked.example", id: "tt0480249" }]));
  await note("autoplay", () =>
    runPipeline(
      {
        request: REQUEST,
        query: {
          type: "movie",
          imdbId: "tt0480249",
          title: "Film",
          year: 2007,
        },
        addons: ADDONS,
        debrids: [],
        score: { activeDebrids: [] },
      } as never,
      new AbortController().signal,
    ),
  );
  return out;
}
const everywhere = (who: string[]) => ({
  picker: who,
  ahead: who,
  "own list": who,
  autoplay: who,
});
const extensions = () => runnableStreamPlugins().map((one) => one.id);

async function hiddenNow(why: string): Promise<void> {
  assert.equal(adultContentHidden(), true, why);
  assert.deepEqual(extensions(), ["plain"], why);
  assert.deepEqual(
    pluginAddons({ groupByRepo: true, includeExtensions: true }).map(
      (one) => one.manifest.behaviorHints,
    ),
    [undefined],
    why,
  );
  assert.deepEqual(await asked(), everywhere(["films"]), why);
}
async function allowedNow(why: string): Promise<void> {
  assert.equal(adultContentHidden(), false, why);
  assert.deepEqual(extensions().sort(), ["grown", "plain"], why);
  assert.deepEqual(await asked(), everywhere(EVERYTHING), why);
}
const begin = async () => {
  const close = await mount(
    <AuthProvider>
      <TogetherProvider>
        <ViewProvider>
          <SettingsProfileBridge />
          <ProfileIdentitySync />
        </ViewProvider>
      </TogetherProvider>
    </AuthProvider>,
  );
  await wait();
  return close;
};
const saved = () => JSON.parse(localStorage.getItem(MIRROR_KEY) ?? "{}").hideContent?.adult;
const real = JSON.parse(
  readFileSync(new URL("./fixtures/settings-1.6.0.json", import.meta.url), "utf8"),
);

for (const kept of ["Pier", "Nuvio"] as const) {
  test(`a child without a choice of its own, after a grown-up who allows it (${kept})`, async () => {
    twoPeople(kept, ALLOWED);
    let close = await begin();
    await allowedNow("the grown-up");
    await open("Sam");
    await hiddenNow("right after switching");
    assert.equal(saved(), false, "the saved choice is not changed");
    await close();
    await hiddenNow("closed, before anything is drawn again");
    close = await begin();
    await hiddenNow("after a restart");
    await open("Alex");
    await allowedNow("the grown-up again");
    await close();
  });

  test(`settings kept by 1.6.0 and before (${kept})`, async () => {
    twoPeople(kept, { ...real, ...ALLOWED, accountProvider: undefined });
    const file = JSON.parse(localStorage.getItem(SHARED_KEY)!);
    file.accountProvider = kept === "Nuvio" ? "nuvio" : "stremio";
    localStorage.setItem(SHARED_KEY, JSON.stringify(file));
    localStorage.setItem(MIRROR_KEY, JSON.stringify(file));
    const close = await begin();
    await allowedNow("the grown-up");
    await open("Sam");
    await hiddenNow("the child");
    await close();
  });
}

for (const linked of [true, false])
  test(`a child's own saved choice that allows it does not count (${linked ? "shared" : "own"} settings)`, async () => {
    twoPeople("Pier", ALLOWED);
    const close = await begin();
    const sam = now.profiles.find((one) => one.name === "Sam")!;
    await act(async () =>
      now.updateProfile(sam.id, {
        hideContent: ALLOWED.hideContent as never,
        settingsLinked: linked,
      }),
    );
    await open("Sam");
    await hiddenNow("the child");
    await open("Alex");
    await allowedNow("the grown-up");
    await close();
  });

test("a child's own filter that hides it still hides it", async () => {
  twoPeople("Pier", ALLOWED);
  const close = await begin();
  const sam = now.profiles.find((one) => one.name === "Sam")!;
  await act(async () =>
    now.updateProfile(sam.id, { hideContent: { ...ALLOWED.hideContent, adult: true } as never }),
  );
  await open("Sam");
  await hiddenNow("the child");
  await close();
});

test("a child's profile made while a grown-up who allows it is open", async () => {
  twoPeople("Pier", ALLOWED);
  const close = await begin();
  await act(
    async () => void now.createProfile({ name: "Kim", color: "#7dd3fc", kid: KID } as never),
  );
  const kim = now.profiles.find((one) => one.name === "Kim")!;
  await act(async () => now.updateProfile(kim.id, { kid: KID } as never));
  await act(async () => void now.selectProfile(kim.id, { unlocked: true, parent: true }));
  await wait();
  await hiddenNow("the new child");
  await close();
});

test("an open grown-up's profile that is made a child's, with no PIN, and back", async () => {
  twoPeople("Pier", ALLOWED);
  const close = await begin();
  await act(async () => void now.createProfile({ name: "Robin", color: "#7dd3fc" } as never));
  const robin = now.profiles.find((one) => one.name === "Robin")!;
  await act(async () => void now.selectProfile(robin.id, { unlocked: true, parent: true }));
  await wait();
  await allowedNow("still a grown-up's");
  await act(async () => now.updateProfile(robin.id, { kid: KID } as never));
  await hiddenNow("at once");
  assert.equal(chosen.settings.hideContent.adult, false, "the saved choice is not changed");
  await act(async () => now.updateProfile(robin.id, { kid: null } as never));
  await allowedNow("a grown-up's again");
  await close();
});

test("a second device that got the grown-up's choice through sync", async () => {
  let theirs = { ...structuredClone(DEFAULT), ...ALLOWED } as typeof DEFAULT;
  const from = emptyBook();
  const line = settingsLine(
    () => theirs,
    (patch) => void (theirs = { ...theirs, ...patch }),
  );
  look(from, [line], 1_790_000_000_000);
  theirs = { ...theirs, hideContent: { ...theirs.hideContent, adult: true } };
  look(from, [line], 1_790_000_060_000);
  theirs = { ...theirs, hideContent: { ...theirs.hideContent, adult: false } };
  look(from, [line], 1_790_000_120_000);

  twoPeople("Pier");
  const close = await begin();
  await open("Sam");
  const here = [settingsLine(() => chosen.settings, chosen.update)];
  const book = emptyBook();
  look(book, here, 1_790_000_000_000);
  await act(async () => void merge(book, here, structuredClone(from.items), 1_790_000_180_000));
  await wait();
  assert.equal(saved(), false, "the choice came over");
  await hiddenNow("the child on the second device");
  await open("Alex");
  await allowedNow("the grown-up on the second device");
  await close();
});

/** An add-on that lists, describes and has subtitles too. */
const whole = (id: string, name: string, adult = false) => {
  const one = addon(id, name, adult);
  return {
    ...one,
    manifest: {
      ...one.manifest,
      resources: ["stream", "catalog", "meta", "subtitles"],
      catalogs: [{ type: "movie", id: "top", name: `List of ${id}`, extra: [{ name: "search" }] }],
    },
  };
};
const WHOLE = [whole("films", "Films"), whole("marked", "Quiet Name", true), whole("named", "XXX")];
const answers = async (input: RequestInfo | URL) => {
  const at = new URL(String(input instanceof Request ? input.url : input));
  const id = at.hostname.replace(".example", "");
  const one = WHOLE.find((each) => each.manifest.id === id);
  if (!one) return Response.json({ error: "not here" }, { status: 404 });
  if (at.pathname === "/manifest.json") return Response.json(one.manifest);
  hits.push(id);
  const metas = [1, 2].map((n) => ({ id: `${id}:${n}`, type: "movie", name: `Film ${n} ${id}` }));
  return Response.json({
    metas,
    meta: metas[0],
    subtitles: [{ id: "1", lang: "eng", url: `https://${id}.example/a.srt` }],
  });
};
const who = () => [...new Set(hits)].filter((one) => EVERYTHING.includes(one)).sort();

const { installFromUrl } = await import("../src/lib/addon-store.ts");
const catalogs = await import("../src/lib/addons.ts");
const { listBrowseCatalogs } = await import("../src/lib/catalog-browse.ts");
const { searchAddonGroups } = await import("../src/lib/search-addons.ts");
const { createSearchAddons } = await import("../src/lib/search-addon-list.ts");
const { metadataAddons } = await import("../src/lib/meta-resource.ts");
const { searchAddons } = await import("../src/lib/subtitles/providers/addons.ts");
const { pinCatalog } = await import("../src/lib/pinned-catalogs.ts");
const { TraktProvider } = await import("../src/lib/trakt/provider.tsx");
const { SimklProvider } = await import("../src/lib/simkl/provider.tsx");
const { AnilistProvider } = await import("../src/lib/anilist/provider.tsx");
const { MalProvider } = await import("../src/lib/mal/provider.tsx");
const { LetterboxdProvider } = await import("../src/lib/stremboxd/provider.tsx");
const { LocalWatchlistProvider } = await import("../src/lib/local-watchlist.tsx");
const { MediaFavoritesProvider } = await import("../src/lib/media-favorites.tsx");
const { usePinnedCatalogRows } = await import("../src/views/home/hooks/use-pinned-rows.ts");
const { useBpCatalog } = await import("../src/views/big-picture/use-bp-catalog.ts");

async function seen(): Promise<Record<string, string[]>> {
  const out: Record<string, string[]> = {};
  const note = async (how: string, work: () => Promise<unknown>) => {
    hits = [];
    await work();
    out[how] = who();
  };
  out.rows = (await catalogs.loadAddonRows(null)).map((row) => row.metas[0].addonOrigin!.id).sort();
  out.browse = (await listBrowseCatalogs(null, { pluginRows: false }))
    .map((one) => one.key.split("-")[0])
    .sort();
  await note("search", async () => searchAddonGroups(await createSearchAddons().get(null), "film"));
  await note("saved row", () =>
    Promise.all(
      WHOLE.map((one) =>
        catalogs.createAddonCatalogFetcher({
          base: one.transportUrl.replace("/manifest.json", ""),
          type: "movie",
          id: "top",
        })(2),
      ),
    ),
  );
  await note("title", () =>
    Promise.all(
      WHOLE.map((one) =>
        catalogs.fetchAddonMeta(one.transportUrl.replace("/manifest.json", ""), "movie", "tt7"),
      ),
    ),
  );
  out["title by id"] = (await metadataAddons(null)).map((one) => one.manifest.id).sort();
  await note("subtitles", () =>
    searchAddons(WHOLE as never[], { type: "movie", imdbId: "tt0480249" } as never, 2000),
  );
  return out;
}
const PLACES = ["rows", "browse", "search", "saved row", "title", "title by id", "subtitles"];
const inAll = (ids: string[]) => Object.fromEntries(PLACES.map((place) => [place, ids]));

let shownPinned: string[] = [];
let shownTv: string[] = [];
function Shelves() {
  shownPinned = usePinnedCatalogRows("movies").map((row) => row.name);
  shownTv = useBpCatalog().rows.map((row) => row.name);
  return null;
}
const PINNED = WHOLE.map(({ manifest: { id } }) => ({
  id: `catalog:${id}`,
  source: "catalog",
  name: `Pinned ${id}`,
  section: "movies",
  sections: ["movies"],
  params: { base: `https://${id}.example`, type: "movie", id: "top" },
}));

for (const how of ["opened", "made a child's while open"] as const)
  test(`an 18+ add-on's lists, titles and subtitles are nowhere for a child (${how})`, async () => {
    const before = globalThis.fetch;
    globalThis.fetch = window.fetch = answers as typeof fetch;
    twoPeople("Pier", { ...ALLOWED, homeMode: "classic" });
    PINNED.forEach((one) => pinCatalog(one as never));
    const close = await mount(
      <AuthProvider>
        <TogetherProvider>
          <ViewProvider>
            <SettingsProfileBridge />
            <ProfileIdentitySync />
            <TraktProvider>
              <SimklProvider>
                <AnilistProvider>
                  <MalProvider>
                    <LetterboxdProvider>
                      <MediaFavoritesProvider>
                        <LocalWatchlistProvider>
                          <Shelves />
                        </LocalWatchlistProvider>
                      </MediaFavoritesProvider>
                    </LetterboxdProvider>
                  </MalProvider>
                </AnilistProvider>
              </SimklProvider>
            </TraktProvider>
          </ViewProvider>
        </TogetherProvider>
      </AuthProvider>,
    );
    try {
      await act(async () => void now.createProfile({ name: "Robin", color: "#7dd3fc" } as never));
      const robin = now.profiles.find((one) => one.name === "Robin")!;
      const go = (id: string) =>
        act(async () => void now.selectProfile(id, { unlocked: true, parent: true }));
      await go(robin.id);
      await act(async () => {
        for (const one of WHOLE) await installFromUrl(one.transportUrl);
        window.dispatchEvent(new CustomEvent("harbor:addons-changed"));
      });
      await wait(400);
      const all = EVERYTHING.map((id) => `List of ${id}`);
      const pinned = EVERYTHING.map((id) => `Pinned ${id}`);
      assert.deepEqual(await seen(), inAll(EVERYTHING), "the grown-up");
      assert.deepEqual([...shownTv].sort(), all, "TV Home of the grown-up");
      assert.deepEqual([...shownPinned].sort(), pinned, "saved rows of the grown-up");
      const saved = localStorage.getItem(MIRROR_KEY);

      if (how === "opened") await go(now.profiles.find((one) => one.name === "Alex")!.id);
      await act(async () => now.updateProfile(robin.id, { kid: KID } as never));
      if (how === "opened") await go(robin.id);
      const early = [...shownTv, ...shownPinned].filter((name) => /marked|named/.test(name));
      assert.deepEqual(early, [], "nothing left of them at once");
      await wait(400);
      assert.deepEqual(await seen(), inAll(["films"]), "the child");
      assert.deepEqual(shownTv, ["List of films"], "TV Home of the child");
      assert.deepEqual(shownPinned, ["Pinned films"], "saved rows of the child");
      if (how !== "opened") assert.equal(localStorage.getItem(MIRROR_KEY), saved, "nothing saved");

      await act(async () => now.updateProfile(robin.id, { kid: null } as never));
      await wait(400);
      assert.deepEqual(await seen(), inAll(EVERYTHING), "a grown-up's again");
      assert.deepEqual([...shownTv].sort(), all, "TV Home is back");
      assert.deepEqual([...shownPinned].sort(), pinned, "saved rows are back");
    } finally {
      await close();
      globalThis.fetch = window.fetch = before;
    }
  });
