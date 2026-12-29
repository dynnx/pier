import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { beforeEach, test } from "node:test";

// Play in the quick panel started a show at its first episode when the account or the episode
// list was slow, and that place was then saved over the real one.
const page = new URL("../src/views/big-picture/bp-detail.tsx", import.meta.url);
const REAL = /play-request|episode-ids|resume-mark|saved-place|library-item|focus-meta|bp-i18n/;
const fakes: Record<string, string> = {
  useBpDetail: "() => globalThis.fakePage",
  useBpAnimeDetail: "() => ({ owns: false, loading: false, detail: null, episodes: [] })",
  useBpTrackers: "() => []",
  useBpDetailActions: "() => []",
  useBpWatchOrder: "() => ({ steps: [], story: false })",
  useBpEpisodeStrip: "() => ({ episodes: [] })",
  useBpTitleAwards: "() => []",
  useBpCardBadges: "() => ({ badges: [] })",
  useBpStudio: "() => false",
  useHeroLogos: "() => ({})",
  useHideAnimeMetas: "(list) => list",
  useInLocalLibrary: "() => false",
  useTitleMediaServers: "() => []",
  resolveTrailerCandidates: "async () => []",
};
// Only the page itself and what decides where to start are real; its rows are left out.
const names = new Map<string, string[]>();
for (const [, list, from] of readFileSync(page, "utf8").matchAll(
  /import \{([^}]*)\} from "(\.[^"]*|@\/(?:components|hooks|lib)\/[^"]*)"/g,
)) {
  if (REAL.test(from) || /@\/lib\/(settings|view|cinemeta|season-lock|ratings)/.test(from))
    continue;
  const wanted = list.split(",").map((name) => name.trim());
  names.set(
    from,
    wanted.filter((name) => name && !name.startsWith("type ")),
  );
}
const hook = registerHooks({
  resolve: (specifier, context, next) =>
    context.parentURL?.split("?")[0] === page.href && names.has(specifier)
      ? { url: `fake:${specifier}`, format: "module", shortCircuit: true }
      : next(specifier, context),
  load: (url, context, next) => {
    if (url.endsWith("/src/lib/auth.tsx"))
      return {
        format: "module",
        shortCircuit: true,
        source: `export const useAuth = () => ({ authKey: "key" });
          export const readActiveStremioAuthKey = () => "key";
          export const isStremioKeySignedIn = () => true;
          export const stremioAccountId = () => "me";
          export const resolveEffectiveStremioAuthKey = (key) => key;
          export const readPrimaryStremioSession = () => null;`,
      };
    if (!url.startsWith("fake:")) return next(url, context);
    const source = names
      .get(url.slice(5))!
      .map((name) => `export const ${name} = ${fakes[name] ?? "() => null"};`)
      .join("\n");
    return { format: "module", shortCircuit: true, source };
  },
});
await import("./helpers/picker-dom.tsx");
const React = await import("react");
const { createRoot } = await import("react-dom/client");
const { SettingsProvider } = await import("../src/lib/settings.tsx");
const { requestBpPlay } = await import("../src/views/big-picture/bp-play-request.ts");
const { forgetLocalCw } = await import("../src/lib/local-cw.ts");
const { BpDetail } = await import(page.href);
hook.deregister();

const videos = [1, 2].flatMap((season) =>
  [1, 2, 3, 4, 5].map((episode) => ({
    id: `tt100:${season}:${episode}`,
    season,
    episode,
    released: "2020-01-01T00:00:00Z",
  })),
);
const show = { id: "tt100", type: "series", name: "Show" };
const record = {
  _id: "tt100",
  type: "series",
  name: "Show",
  _mtime: new Date().toISOString(),
  state: { season: 2, episode: 5, timeOffset: 600_000, duration: 3_600_000 },
};
const pageAs = (episodes: boolean) => ({
  meta: episodes ? { ...show, videos } : show,
  detail: null,
  collection: null,
  providers: [],
  loading: !episodes,
  episodesKnown: episodes,
});
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** Opens the title page with Play pressed; the account answers after `account` ms, or never. */
async function open(
  account: number | "fails",
  list: number,
  intent = () => requestBpPlay("series:tt100"),
) {
  globalThis.fetch = (async (url: unknown) => {
    if (!String(url).includes("datastoreGet")) return new Response("{}", { status: 404 });
    if (account === "fails") return new Response("busy", { status: 503 });
    await wait(account);
    return new Response(JSON.stringify({ result: [record] }));
  }) as typeof fetch;
  const started: string[] = [];
  const root = createRoot(document.getElementById("root")!);
  const draw = () =>
    root.render(
      <SettingsProvider>
        <BpDetail
          metaId="series:tt100"
          onSelect={() => {}}
          onSources={(_meta: unknown, ep: { season: number; episode: number }) =>
            started.push(`${ep.season}:${ep.episode}`)
          }
        />
      </SettingsProvider>,
    );
  (globalThis as any).fakePage = pageAs(list === 0);
  intent();
  await React.act(async () => draw());
  await React.act(async () => wait(list));
  (globalThis as any).fakePage = pageAs(true);
  await React.act(async () => draw());
  // Long enough on a busy computer too; a test that wants nothing started sits it out.
  const until = Date.now() + (account === "fails" ? 1200 : 6000);
  // Several short acts: React only takes in what came when one ends.
  while (!started.length && Date.now() < until) await React.act(async () => wait(50));
  await React.act(async () => wait(100));
  await React.act(async () => root.unmount());
  return started;
}
beforeEach(() => {
  localStorage.clear();
  forgetLocalCw();
});

test("a slow account is waited for", async () => {
  assert.deepEqual(await open(900, 0), ["2:5"]);
});

test("a slow episode list is waited for", async () => {
  assert.deepEqual(await open(0, 700), ["2:5"]);
});

test("an account that gives no answer starts nothing by itself", async () => {
  assert.deepEqual(await open("fails", 0), []);
});

test("an episode named by a card starts at once", async () => {
  const named = () => requestBpPlay("series:tt100", { season: 2, episode: 3 });
  assert.deepEqual(await open(900, 0, named), ["2:3"]);
});
