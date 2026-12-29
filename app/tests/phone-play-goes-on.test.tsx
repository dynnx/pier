import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { beforeEach, test } from "node:test";

// Play on the phone's page of a show started its first episode, whatever was watched already.
const fake: Record<string, string> = {
  "/src/lib/meta-resource.ts": `export const resolveMeta = (...a) => globalThis.fakeList(...a);
    export const PREFERRED_TEXT_SCORE = 1000;
    export const preferCustomMeta = () => false;
    export const metadataAddons = async () => [];
    export const resolveAddonMetaSource = async () => null;
    export const preferredMeta = async () => null;
    export const preferredVideoMap = () => new Map();
    export const preferredVideoName = () => "";
    export const preferredVideoOverview = () => "";
    export const hasCustomMetaAddon = () => false;
    export const hasCustomMetaAddonAsync = async () => false;`,
  "/src/lib/view.tsx": "export const useView = () => globalThis.fakeView;",
  "/src/lib/profiles.tsx": `export const anyProfileSharesStremioWith = () => false;
    export const useProfiles = () =>
    ({ selectProfile() {}, pickerOpen: false, activeId: globalThis.fakeWho ?? "ann" });`,
  "/src/lib/auth.tsx": `export const useAuth = () => ({ authKey: "key" });
    export const readActiveStremioAuthKey = () => "key";
    export const isStremioKeySignedIn = () => true;
    export const stremioAccountId = () => "me";
    export const resolveEffectiveStremioAuthKey = (key) => key;
    export const readPrimaryStremioSession = () => null;`,
  "/src/lib/media-server/jellyfin-emby.ts": "export class JellyfinEmbyAdapter {}",
  "/src/lib/media-server/plex.ts": "export class PlexAdapter {}",
};
const hook = registerHooks({
  load: (url, context, next) => {
    const name = Object.keys(fake).find((end) => url.endsWith(end));
    return name ? { format: "module", shortCircuit: true, source: fake[name] } : next(url, context);
  },
});
await import("./helpers/picker-dom.tsx");
const React = await import("react");
const { createRoot } = await import("react-dom/client");
const { SettingsProvider } = await import("../src/lib/settings.tsx");
const { RemoteOpenBridge } = await import("../src/lib/remote/remote-open-bridge.tsx");
const { forgetLocalCw, saveLocalCw } = await import("../src/lib/local-cw.ts");
hook.deregister();

const videos = [1, 2].flatMap((season) =>
  [1, 2, 3].map((episode) => ({
    id: `tt100:${season}:${episode}`,
    season,
    episode,
    released: "2020-01-01T00:00:00Z",
  })),
);
const HOUR = 3_600_000;
const record = (season: number, episode: number, timeOffset = 600_000) => ({
  _id: "tt100",
  type: "series",
  name: "Show",
  _mtime: new Date().toISOString(),
  state: { season, episode, timeOffset, duration: HOUR },
});

/** Who is chosen while the show is still looked up. */
let next = "";
/** Sends what the phone sends and says which episode the computer opened, and if by itself. */
async function played(account: object | "fails" | null, ...asked: object[]) {
  globalThis.fetch = (async (url: unknown) => {
    if (!String(url).includes("datastoreGet")) return new Response("{}", { status: 404 });
    if (account === "fails") return new Response("busy", { status: 503 });
    return new Response(JSON.stringify({ result: account ? [account] : [] }));
  }) as typeof fetch;
  const opened: string[] = [];
  (globalThis as any).fakeList = async () => {
    await new Promise((done) => setTimeout(done, 100));
    return { id: "tt100", type: "series", name: "Show", videos };
  };
  (globalThis as any).fakeView = {
    openPicker: (meta: any, ep: any, { autoPlay }: any) =>
      opened.push(`${meta.id} ${ep ? `${ep.season}:${ep.episode}` : "-"} ${autoPlay}`),
  };
  const root = createRoot(document.getElementById("root")!);
  const show = () =>
    root.render(
      <SettingsProvider>
        <RemoteOpenBridge />
      </SettingsProvider>,
    );
  await React.act(async () => show());
  await React.act(async () => {
    for (const more of asked.length ? asked : [{}])
      window.dispatchEvent(
        new CustomEvent("harbor:remote-open", {
          detail: {
            action: "playMeta",
            metaId: "tt100",
            metaType: "series",
            name: "Show",
            ...more,
          },
        }),
      );
    // The list of episodes is still on its way when the next person is chosen.
    await new Promise((done) => setTimeout(done, 50));
  });
  if (next) {
    (globalThis as any).fakeWho = next;
    await React.act(async () => show());
  }
  await React.act(async () => {
    await new Promise((done) => setTimeout(done, 300));
  });
  await React.act(async () => root.unmount());
  return opened;
}
beforeEach(() => {
  next = "";
  delete (globalThis as any).fakeWho;
  localStorage.clear();
  forgetLocalCw();
});

test("Play without an episode goes on where the account was", async () => {
  assert.deepEqual(await played(record(2, 2)), ["tt100 2:2 true"]);
});

test("a finished episode leads to the next", async () => {
  assert.deepEqual(await played(record(1, 3, HOUR * 0.97)), ["tt100 2:1 true"]);
});

test("what was watched on this computer counts too", async () => {
  saveLocalCw({
    id: "tt100",
    type: "series",
    name: "Show",
    season: 1,
    episode: 2,
    positionMs: 600_000,
    durationMs: HOUR,
    t: Date.now(),
  });
  assert.deepEqual(await played(null), ["tt100 1:2 true"]);
});

test("a show never begun starts at its first episode", async () => {
  assert.deepEqual(await played(null), ["tt100 1:1 true"]);
});

test("without an answer from the account the first episode does not start by itself", async () => {
  assert.deepEqual(await played("fails"), ["tt100 1:1 false"]);
});

test("a named episode is played as named, and the last thing asked for wins", async () => {
  assert.deepEqual(await played(record(2, 2), { season: 1, episode: 3 }), ["tt100 1:3 true"]);
  assert.deepEqual(await played(record(2, 2), {}, { metaId: "tt7", metaType: "movie" }), [
    "tt7 - true",
  ]);
});

test("what one person asked for does not start for the one who is chosen meanwhile", async () => {
  next = "kid";
  assert.deepEqual(await played(record(2, 2)), []);
});
