import assert from "node:assert/strict";
import test, { afterEach } from "node:test";
import { act, renderElement } from "./helpers/picker-dom";

const { useState } = await import("react");
const { ChannelPicker } = await import("../src/views/multiview/channel-picker");
const { ALL_PLAYLISTS, PlaylistSelect } = await import("../src/views/live/playlist-select");
const { useKeyboardNavigation } = await import("../src/lib/keyboard-navigation");
const { consumeBack } = await import("../src/lib/back-intercept");
const { FavoritesProvider } = await import("../src/lib/iptv/favorites");
const store = await import("../src/lib/iptv/store");
type Source = Parameters<typeof PlaylistSelect>[0]["sources"][number];
type Pickers = Parameters<typeof ChannelPicker>[0];

Object.assign(globalThis, {
  HTMLTextAreaElement: window.HTMLTextAreaElement,
  HTMLInputElement: window.HTMLInputElement,
  HTMLSelectElement: window.HTMLSelectElement,
});
document.hasFocus = () => true;

const sources = (count: number): Source[] =>
  Array.from({ length: count }, (_, at) => ({
    id: `p${at}`,
    name: `Playlist ${at}`,
    kind: "m3u",
    url: `http://lists.example/p${at}.m3u`,
    epgUrl: "http://lists.example/guide.xml",
  }));
const channel = (id: string, group: string) => ({
  id,
  name: `${id} ${group}`,
  group,
  url: `http://tv.example/${id}.m3u8`,
});

const settle = () => act(() => new Promise((done) => setTimeout(done, 30)));
const trigger = () => document.querySelector<HTMLElement>('[aria-haspopup="listbox"]');
const panel = () => document.querySelector<HTMLElement>("[data-playlist-panel]");
const field = () => panel()?.querySelector("input") ?? null;
const options = () => [...(panel()?.querySelectorAll<HTMLElement>('[role="option"]') ?? [])];
const texts = () => options().map((one) => one.textContent);
const on = () => (document.activeElement as HTMLElement | null)?.textContent;
const open = async () => {
  await act(() => trigger()!.click());
  await settle();
};
const key = async (name: string, more: KeyboardEventInit = {}) => {
  await act(() => {
    document.activeElement!.dispatchEvent(
      new window.KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true, ...more }),
    );
  });
  await settle();
};
const type = async (text: string) => {
  const input = field()!;
  await act(() => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!.call(
      input,
      text,
    );
    input.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
};

let page: { unmount: () => Promise<void> } | null = null;
let chosen: string[] = [];
let closed = 0;
let left = 0;
afterEach(async () => {
  await page?.unmount();
  page = null;
  chosen = [];
  closed = left = 0;
  store.clearPlaylistCache();
});

function Keys({ children }: { children: React.ReactNode }) {
  useKeyboardNavigation({
    enabled: true,
    onBack: () => {
      if (!consumeBack()) left++;
      return true;
    },
  });
  return <FavoritesProvider>{children}</FavoritesProvider>;
}

function One({ count, all }: { count: number; all?: boolean }) {
  const [value, set] = useState("p0");
  return (
    <Keys>
      <PlaylistSelect
        all={all}
        sources={sources(count)}
        value={value}
        onChange={(id) => {
          chosen.push(id);
          set(id);
        }}
      />
    </Keys>
  );
}
const show = async (count: number, all = false) => {
  page = await renderElement(<One count={count} all={all} />);
  await settle();
};

test("the last of 30 playlists can be reached and chosen, in a list that scrolls", async () => {
  await show(30);
  await open();
  assert.equal(options().length, 30);
  const list = panel()!.querySelector<HTMLElement>('[role="listbox"]')!;
  assert.match(list.className, /overflow-y-auto/);
  assert.match(list.className, /min-h-0/);
  assert.ok(Number.parseFloat(panel()!.style.maxHeight) <= window.innerHeight);
  assert.ok(document.body === panel()!.parentElement, "nothing on the page can cut it off");
  await act(() => options().at(-1)!.click());
  assert.deepEqual(chosen, ["p29"]);
  assert.equal(panel(), null);
  assert.match(trigger()!.textContent!, /Playlist 29/);
  assert.equal(document.activeElement, trigger());
});

test("arrows, Home, End and Enter with the keyboard, also from the search box", async () => {
  await show(30);
  await open();
  assert.equal(document.activeElement, field());
  await key("ArrowDown");
  assert.match(on()!, /Playlist 0/);
  await key("ArrowUp");
  assert.equal(document.activeElement, field());
  await key("ArrowDown");
  await key("ArrowDown");
  assert.match(on()!, /Playlist 1/);
  await key("End");
  assert.match(on()!, /Playlist 29/);
  await key("ArrowDown");
  assert.match(on()!, /Playlist 29/, "stays on the last one");
  await key("Home");
  assert.match(on()!, /Playlist 0/);
  await key("Tab", { shiftKey: true });
  assert.equal(document.activeElement, field());
  await type("list 17");
  assert.deepEqual(texts(), ["Playlist 17"]);
  await key("Enter");
  assert.deepEqual(chosen, ["p17"]);
});

test("nothing found says so and Enter chooses nothing", async () => {
  await show(30, true);
  await open();
  await type("zzz");
  assert.deepEqual(texts(), ["All playlists"]);
  assert.match(panel()!.textContent!, /No matches/);
  await key("Enter");
  assert.deepEqual(chosen, []);
});

test("few playlists have no search box, one has no selector", async () => {
  await show(8);
  await open();
  assert.equal(field(), null);
  assert.match(on()!, /Playlist 0/);
  await page!.unmount();
  await show(1);
  assert.equal(trigger(), null);
});

test("a click outside closes it", async () => {
  await show(3);
  await open();
  await act(() =>
    document.body.dispatchEvent(new window.MouseEvent("pointerdown", { bubbles: true })),
  );
  assert.equal(panel(), null);
});

test("says how many channels, and which one failed or is on its way", async () => {
  const [a, b, c] = sources(3);
  let release!: () => void;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("p1")) return new Response("", { status: 404 });
    if (url.includes("p2")) await new Promise<void>((done) => (release = done));
    return new Response(
      "#EXTM3U\n#EXTINF:-1,A\nhttp://tv.example/a\n#EXTINF:-1,B\nhttp://tv.example/b",
    );
  }) as typeof fetch;
  await store.loadPlaylist(a);
  await assert.rejects(store.loadPlaylist(b));
  const late = store.loadPlaylist(c);
  await settle();
  page = await renderElement(
    <PlaylistSelect all loadsAll sources={[a, b, c]} value={ALL_PLAYLISTS} onChange={() => {}} />,
  );
  await open();
  assert.deepEqual(texts(), [
    "All playlists2 channels",
    "Playlist 02 channels",
    "Playlist 1Failed to load",
    "Playlist 2Loading…",
  ]);
  release();
  await act(() => late.then(() => {}));
  assert.equal(texts()[3], "Playlist 22 channels");
});

function Window({ count, over }: { count: number; over?: Partial<Pickers> }) {
  const list = sources(count);
  const playlists = new Map(
    list.map((one, at) => [
      one.id,
      {
        id: one.id,
        name: one.name,
        fetchedAt: 0,
        channels: [channel(`c${at}`, "News"), ...(at === 0 ? [channel("only", "Films")] : [])],
      },
    ]),
  ) as unknown as Pickers["playlists"];
  return (
    <Keys>
      <ChannelPicker
        channels={[...playlists.values()].flatMap((one) => one.channels)}
        epg={null}
        sources={list}
        playlists={playlists}
        loading={false}
        onSelect={() => {}}
        onAddManual={() => {}}
        onClose={() => closed++}
        {...over}
      />
    </Keys>
  );
}
const cards = () => [...document.querySelectorAll("[data-channel-picker] [data-scroll-anchor]")];
const press = (label: RegExp) =>
  act(() =>
    [...document.querySelectorAll<HTMLElement>("[data-channel-picker] button")]
      .find((one) => label.test(one.textContent!))!
      .click(),
  );

test("the channel window: the last of 30 shows its channels, and Escape goes one step", async () => {
  page = await renderElement(<Window count={30} />);
  await settle();
  await open();
  await key("Escape");
  assert.equal(panel(), null);
  assert.equal(closed, 0, "only the list closes");
  assert.equal(left, 0);
  await open();
  await act(() => options().at(-1)!.click());
  await settle();
  assert.equal(cards().length, 1);
  assert.match(cards()[0].textContent!, /c29/);
  await key("Escape");
  assert.equal(closed, 1);
  assert.equal(left, 0);
});

test("a category the new playlist does not have goes back to all", async () => {
  page = await renderElement(<Window count={3} />);
  await settle();
  await press(/^Films/);
  await settle();
  assert.equal(cards().length, 1);
  await open();
  await act(() => options()[2].click());
  await settle();
  assert.equal(cards().length, 1);
  assert.match(cards()[0].textContent!, /c1/);
});

test("a playlist that failed says so in the channel window and can be tried again", async () => {
  const [, bad] = sources(2);
  let asked = 0;
  globalThis.fetch = (async () => (asked++, new Response("", { status: 404 }))) as typeof fetch;
  await assert.rejects(store.loadPlaylist(bad));
  page = await renderElement(<Window count={2} over={{ playlists: new Map(), loading: true }} />);
  await settle();
  await open();
  await act(() => options()[2].click());
  await settle();
  assert.match(document.body.textContent!, /Couldn't load this playlist/);
  const before = asked;
  await press(/^Retry$/);
  await settle();
  assert.ok(asked > before);
});

test("a new playlist starts without the old search, and a removed one gives way to all", async () => {
  let take!: (count: number) => void;
  const Shrinks = () => {
    const [count, set] = useState(3);
    take = set;
    return <Window count={count} />;
  };
  page = await renderElement(<Shrinks />);
  await settle();
  const search = document.querySelector<HTMLInputElement>("[data-channel-picker] input")!;
  await act(() => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!.call(
      search,
      "Films",
    );
    search.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
  await settle();
  assert.equal(cards().length, 1);
  await open();
  await act(() => options()[3].click());
  await settle();
  assert.equal(search.value, "");
  assert.match(cards()[0].textContent!, /c2/);
  await act(() => take(2));
  await settle();
  assert.match(trigger()!.textContent!, /All playlists/);
  assert.equal(cards().length, 3);
  await open();
  await act(() => take(1));
  assert.equal(panel(), null);
  await act(() => take(2));
  assert.equal(panel(), null, "the list does not open by itself");
});

test("the list goes with its page, and the mouse's back button closes only the list", async () => {
  let shown!: (on: boolean) => void;
  const Page = () => {
    const [active, set] = useState(true);
    shown = set;
    return (
      <Keys>
        <PlaylistSelect active={active} sources={sources(3)} value="p0" onChange={() => {}} />
      </Keys>
    );
  };
  page = await renderElement(<Page />);
  await open();
  assert.match(texts()[0]!, /Loading…/, "the chosen one is on its way");
  const back = new window.Event("harbor:local-back", { cancelable: true });
  await act(() => window.dispatchEvent(back));
  assert.equal(panel(), null);
  assert.equal(back.defaultPrevented, true);
  await open();
  await act(() => shown(false));
  assert.equal(panel(), null);
  await act(() => shown(true));
  assert.equal(panel(), null);
});
