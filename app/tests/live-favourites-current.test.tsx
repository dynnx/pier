import assert from "node:assert/strict";
import test from "node:test";
import { act } from "./helpers/picker-dom";

const { createRoot } = await import("react-dom/client");
const { FAVORITES_GROUP_KEY, FavoritesProvider, useFavorites } =
  await import("../src/lib/iptv/favorites");
const { useChannelPipeline } = await import("../src/views/live/hooks/use-channel-pipeline");
const { shapePlaylist } = await import("../src/lib/iptv/store");
type Channel = Parameters<ReturnType<typeof useFavorites>["toggle"]>[0];

const source = { id: "pl1", name: "My TV", url: "http://one.example/list.m3u" };
const channel = (name: string, url: string): Channel => ({
  id: "pl1::xt::7",
  tvgId: null,
  name,
  logo: null,
  group: "News",
  url,
  catchupSource: "http://one.example/then",
  durationSec: null,
  attrs: { "user-agent": "Player" },
});

test("a favourite plays the channel as the list has it now (BUG 466)", async () => {
  let favorites!: ReturnType<typeof useFavorites>;
  let shown: Channel[] = [];
  const View = ({ lists }: { lists: Channel[][] }) => {
    favorites = useFavorites();
    shown = useChannelPipeline({
      playlist: null,
      region: "US",
      preferredLanguages: ["en"],
      mode: "grid",
      group: FAVORITES_GROUP_KEY,
      query: "",
      favorites,
      allPlaylists: new Map(lists.map((l) => [source.id, shapePlaylist(source, l)])),
      allSources: [source],
      offSources: new Set(),
    }).visible;
    return null;
  };
  /** Opens the app with these lists: what was saved before is read again. */
  const open = async (lists: Channel[][], step?: () => void) => {
    const root = createRoot(document.getElementById("root")!);
    await act(() =>
      root.render(
        <FavoritesProvider>
          <View lists={lists} />
        </FavoritesProvider>,
      ),
    );
    if (step) await act(step);
    const got = shown.map((c) => [c.name, c.url, c.group, c.attrs["user-agent"], c.catchupSource]);
    await act(() => root.unmount());
    return got;
  };
  const first = channel("News", "http://one.example/old/7.ts");
  const moved = channel("News", "http://one.example/new/7.ts");
  const other = channel("Cartoons", "http://two.example/7.ts");
  const full = (c: Channel) => [[c.name, c.url, "My TV", "Player", "http://one.example/then"]];
  const stored = (c: Channel) => [[c.name, c.url, "My TV", undefined, null]];

  assert.deepEqual(await open([[first]], () => favorites.toggle(first)), full(first));
  assert.deepEqual(await open([]), stored(first));
  // The number belongs to something else now: that isn't the favourite.
  assert.deepEqual(await open([[other]]), stored(first));
  // Twice in the list: the one that was chosen.
  assert.deepEqual(await open([[moved, first]]), full(first));
  assert.deepEqual(await open([[moved]]), full(moved));
  assert.deepEqual(await open([]), stored(moved));
});
