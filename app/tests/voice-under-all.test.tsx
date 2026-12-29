// Dub was chosen on a title's page. Under All it stays Dub, also when an episode is asked for under
// another id of the same show: a card's IMDb id, or the next season's own.
import assert from "node:assert/strict";
import test, { after } from "node:test";
import { act, mount, now, open, twoPeople, wait } from "./helpers/two-people.tsx";
import type { Meta } from "../src/lib/cinemeta.ts";

Object.assign(document.createElement("canvas").constructor.prototype, {
  getContext: () => ({ fillRect() {} }),
});
class Watcher {
  observe() {}
  unobserve() {}
  disconnect() {}
}
Object.assign(window.HTMLElement.prototype, { scrollIntoView() {} });
Object.assign(globalThis, { ResizeObserver: Watcher, IntersectionObserver: Watcher });
twoPeople("Pier");
const { SettingsProfileBridge } = await import("../src/lib/settings-profile-bridge.tsx");
const { AuthProvider } = await import("../src/lib/auth.tsx");
const { TogetherProvider } = await import("../src/lib/together/provider.tsx");
const { ViewProvider, useView } = await import("../src/lib/view.tsx");
const { installFromUrl } = await import("../src/lib/addon-store.ts");
const { clearAddonStreamCache } = await import("../src/lib/streams/addons.ts");
const { EpisodePlace } = await import("../src/views/detail/anime-source/episode-place.tsx");
const { pickAudio, playHere, rememberHeard, useAnimeSource } =
  await import("../src/lib/anime-source.ts");
const { wantedVoice } = await import("../src/lib/voice-choice.ts");
// The providers keep their clocks running.
after(() => setTimeout(() => process.exit(), 100));

const file = (name: string, title: string) => ({
  name,
  title,
  url: `https://quiet.example/${name}.mp4`,
  behaviorHints: { filename: title, videoSize: 4e9 },
});
/** Both voices for every episode, the one with subtitles first. */
globalThis.fetch = window.fetch = (async (input: unknown) => {
  const { hostname, pathname } = new URL(input instanceof Request ? input.url : String(input));
  if (hostname !== "quiet.example") return Response.json({}, { status: 404 });
  if (pathname.endsWith("/manifest.json"))
    return Response.json({
      id: "quiet.example",
      name: "Quiet Name",
      version: "1.0.0",
      catalogs: [],
      types: ["movie", "series"],
      resources: ["stream"],
      idPrefixes: ["tt", "kitsu"],
    });
  if (!pathname.includes("/stream/"))
    return new Response("x".repeat(64), { headers: { "content-length": "4000000000" } });
  const path = decodeURIComponent(pathname);
  const n = /(\d+)\.json$/.exec(path)![1];
  const season = path.includes("kitsu:43") ? 2 : 1;
  const named = `Kite.Garden.S0${season}E0${n}.English`;
  return Response.json({
    streams: ["sub", "dub"].map((v) =>
      file(`s${season}${v}${n}`, `${named}.${v === "sub" ? "Sub" : "Dub"}.1080p.WEB-DL.mkv`),
    ),
  });
}) as typeof fetch;

const SHOW = { id: "kitsu:42", type: "series", name: "Kite Garden" } as never as Meta;
const NEXT_SEASON = { ...(SHOW as object), id: "kitsu:43", name: "Kite Garden 2" } as never as Meta;
const CARD = { ...(SHOW as object), id: "tt0222222" } as never as Meta;
const episode = (n: number, show = 42, season = 1) => ({
  season,
  episode: n,
  name: `E${n}`,
  kitsuStreamId: `kitsu:${show}:${n}`,
  sourceMetaId: `kitsu:${show}`,
});
const EPISODES = [1, 2, 3].map((n) => ({ id: n, number: n, title: `E${n}` }));

let view: ReturnType<typeof useView>;
let played: string[] = [];
function Page() {
  view = useView();
  const url = view.player?.url.split("/").pop();
  if (url && played.at(-1) !== url) played.push(url);
  const source = useAnimeSource(SHOW.id);
  if (!view.meta) return null;
  return (
    <EpisodePlace
      kind="all"
      order={["torrents", "online"]}
      season="1"
      meta={SHOW}
      episodes={EPISODES as never}
      first={EPISODES[0] as never}
      playOf={((ep: { number: number }) => episode(ep.number)) as never}
      audio={wantedVoice(source, "none" as never)}
      pick={null}
      onPick={() => {}}
      onVoice={(v) => pickAudio([SHOW.id], v as never)}
      onHeard={(v) => rememberHeard([SHOW.id], v as never)}
      filesOf={() => []}
      progressFor={() => ({ ratio: 0, watched: false }) as never}
      anime
    />
  );
}
const until = async (count: number) => {
  for (let i = 0; i < 40 && played.length < count; i++) await wait(100);
};

test("Dub stays Dub under All when the episode is asked for under another id", async () => {
  twoPeople("Pier", { subtitlePreselect: false, tmdbKey: "key" });
  clearAddonStreamCache();
  const close = await mount(
    <AuthProvider>
      <TogetherProvider>
        <ViewProvider>
          <SettingsProfileBridge />
          <Page />
        </ViewProvider>
      </TogetherProvider>
    </AuthProvider>,
  );
  await act(async () => void now.createProfile({ name: "Robin", color: "#7dd3fc" } as never));
  await open("Robin" as never);
  await installFromUrl("https://quiet.example/manifest.json");
  await wait();
  await act(async () => pickAudio([SHOW.id], "dub"));
  await act(async () => view.openPicker(SHOW, episode(1) as never, { autoPlay: true }));
  await until(1);
  await act(async () => playHere({ meta: CARD, episode: episode(2) } as never));
  await until(2);
  await act(async () => playHere({ meta: NEXT_SEASON, episode: episode(1, 43, 2) } as never));
  await until(3);
  assert.deepEqual(played, ["s1dub1.mp4", "s1dub2.mp4", "s2dub1.mp4"]);
  await close();
});
