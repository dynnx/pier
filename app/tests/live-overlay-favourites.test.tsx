import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

// The channel list over the player played a favourite at the address of the day it was chosen.
const fake: Record<string, string> = {
  "/src/views/live/guide/guide-view.tsx":
    "export const GuideView = ({ channels }) => { globalThis.fakeShown = channels; return null; };",
  "/src/views/live/category-sidebar.tsx": "export const CategorySidebar = () => null;",
  "/live-channel-overlay/current-channel-info.tsx": "export const CurrentChannelInfo = () => null;",
  "/live-channel-overlay/inline-source-switcher.tsx":
    "export const InlineSourceSwitcher = () => null;",
  "/src/views/live/hooks/use-epg.ts": `export const useNowTick = () => 0;
    export const useEpg = () => ({ index: null, configured: false, error: null });`,
  "/src/views/live/hooks/use-iptv-playlist.ts":
    "export const useIptvPlaylist = () => ({ state: { kind: 'loading' } });",
  "/src/views/live/hooks/use-all-playlists.ts": `export const useAllPlaylists = (sources, on) =>
    globalThis.fakeLists(sources, on);`,
  "/src/lib/view.tsx": "export const useScrollMemory = () => {};",
};
const hook = registerHooks({
  load: (url, context, next) => {
    const name = Object.keys(fake).find((end) => url.endsWith(end));
    return name ? { format: "module", shortCircuit: true, source: fake[name] } : next(url, context);
  },
});
const { act } = await import("./helpers/picker-dom");
const { createRoot } = await import("react-dom/client");
const { SettingsProvider } = await import("../src/lib/settings");
const { FAVORITES_GROUP_KEY, FavoritesProvider, useFavorites } =
  await import("../src/lib/iptv/favorites");
const { LiveChannelOverlay } =
  await import("../src/components/player/live-channel-overlay/overlay");
hook.deregister();
type Channel = Parameters<ReturnType<typeof useFavorites>["toggle"]>[0];

const sources = [
  { id: "pl1", name: "My TV", url: "http://one.example/list.m3u" },
  { id: "pl2", name: "Other", url: "http://two.example/list.m3u" },
];
const channel = (id: string, url: string): Channel => ({
  id,
  tvgId: null,
  name: "News",
  logo: null,
  group: "News",
  url,
  catchupSource: null,
  durationSec: null,
  attrs: { "user-agent": "Player" },
});

/** Opens the favourites over the player: what was saved before is read again. */
async function open(list: Channel[], chosen: Channel[] = []) {
  const asked = new Set<string>();
  const lists = new Map([["pl1", { channels: list }]]);
  (globalThis as any).fakeLists = (wanted: typeof sources, on: boolean) => {
    if (on) for (const source of wanted) asked.add(source.id);
    return lists;
  };
  let favorites!: ReturnType<typeof useFavorites>;
  const View = () => {
    favorites = useFavorites();
    return (
      <LiveChannelOverlay
        source={sources[1]}
        sources={sources}
        onSelectSource={() => {}}
        currentChannelId={null}
        onSwitch={() => {}}
        onClose={() => {}}
        group={FAVORITES_GROUP_KEY}
        setGroup={() => {}}
        query=""
        setQuery={() => {}}
      />
    );
  };
  const root = createRoot(document.getElementById("root")!);
  await act(() =>
    root.render(
      <SettingsProvider>
        <FavoritesProvider>
          <View />
        </FavoritesProvider>
      </SettingsProvider>,
    ),
  );
  if (chosen.length) await act(() => chosen.forEach((one) => favorites.toggle(one)));
  const shown = ((globalThis as any).fakeShown as Channel[]).map((c) => [
    c.url,
    c.group,
    c.attrs["user-agent"],
  ]);
  await act(() => root.unmount());
  return { shown, asked: [...asked] };
}

test("a favourite over the player plays the channel as its list has it now", async () => {
  const first = channel("pl1::7", "http://one.example/old/7.ts");
  const moved = channel("pl1::7", "http://one.example/new/7.ts");
  await open([first], [first]);
  const now = await open([moved]);
  assert.deepEqual(now.shown, [[moved.url, "My TV", "Player"]]);
  // Only lists that hold a favourite are asked for.
  assert.deepEqual(now.asked, ["pl1"]);
  assert.deepEqual((await open([])).shown, [[moved.url, "My TV", undefined]]);
});
