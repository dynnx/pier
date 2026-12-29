import assert from "node:assert/strict";
import test from "node:test";
import type { Meta } from "../src/lib/cinemeta.ts";

const { stack } = await import("./helpers/title-shell.tsx");
const people = await import("./helpers/two-people.tsx");
const { act, mount, twoPeople } = people;
const React = await import("react");
const { StudioTitleShell } = await import("../src/views/detail/studio/title-panel.tsx");
const { useTitleMenu } = await import("../src/chrome/studio/title-menu.ts");
const { PageTopShade } = await import("../src/chrome/studio/page-top-shade.tsx");
const { useEpisodeLayout } = await import("../src/views/detail/studio/full-title.tsx");
const { FullTitleHero } = await import("../src/views/detail/studio/full-title-hero.tsx");
const { FullEpisodeLine } = await import("../src/views/detail/studio/full-episode-card.tsx");
const { hasEpisodes, pickRelatedRow } = await import("../src/views/detail/studio/related-row.ts");
const { setAssistantMode } = await import("../src/components/assistant/ui-store.ts");
const { saveDetailCustomization, loadDetailCustomization } =
  await import("../src/lib/detail-customization.ts");
const { MediaFavoritesProvider } = await import("../src/lib/media-favorites.tsx");
const { DEFAULT_THEME } = await import("../src/lib/theme.ts");
const { consumeBack } = await import("../src/lib/back-intercept.ts");

const meta = { id: "tt0000001", type: "series", name: "Made up" } as Meta;
let wide = false;
window.matchMedia = ((query: string) => ({
  matches: query.includes("reduced-motion") || (wide && query.includes("min-width")),
  addEventListener() {},
  removeEventListener() {},
})) as never;

let menu: ReturnType<typeof useTitleMenu>;
let layout: ReturnType<typeof useEpisodeLayout>;
let show: (on: { open?: boolean; active?: boolean }) => void;
function Inside() {
  layout = useEpisodeLayout();
  return <main data-inside="" />;
}
function App() {
  const [on, set] = React.useState({ open: true, active: true });
  show = (next) => set((now) => ({ ...now, ...next }));
  menu = useTitleMenu();
  return on.open ? (
    <MediaFavoritesProvider>
      <PageTopShade />
      <StudioTitleShell meta={meta} active={on.active}>
        <Inside />
      </StudioTitleShell>
    </MediaFavoritesProvider>
  ) : null;
}
const $ = <T extends Element = HTMLElement>(what: string) => document.querySelector<T>(what);
const press = (what: string) =>
  act(async () => void $(what)!.dispatchEvent(new MouseEvent("click", { bubbles: true })));

async function full(run: () => Promise<void>, settings: object = {}) {
  twoPeople("Pier", { openTitlesAs: "page", ...settings });
  stack.went = [];
  const close = await mount(<App />);
  try {
    await run();
  } finally {
    await close();
  }
}

test("the menu is away while a title fills the window and back with any other page", () =>
  full(async () => {
    const before = JSON.stringify(people.chosen.settings);
    assert.equal(menu, "hidden");
    await press("[data-full-menu]");
    assert.equal(menu, "over");
    assert.equal($("[data-full-menu]")!.ariaExpanded, "true");
    await press("[data-full-menu]");
    assert.equal(menu, "hidden");
    // The player or Settings on top, then back.
    assert.ok(!$("[data-page-top-shade]"), "the page behind leaves no band on it");
    await act(async () => show({ active: false }));
    assert.equal(menu, null);
    assert.ok($("[data-page-top-shade]"));
    await act(async () => show({ active: true }));
    assert.equal(menu, "hidden");
    await act(async () => show({ open: false }));
    assert.equal(menu, null);
    assert.equal(JSON.stringify(people.chosen.settings), before, "the user's own menu setting");
  }));

test("in a wide window the menu keeps its icons on the picture", async () => {
  wide = true;
  try {
    await full(async () => {
      assert.equal(menu, "beside");
      assert.ok($("[data-beside-menu]"));
      await press("[data-full-menu]");
      assert.equal(menu, "over");
      await act(async () => assert.equal(consumeBack(), true));
      assert.equal(menu, "beside");
      assert.equal(consumeBack(), false, "Esc leaves the title");
    });
  } finally {
    wide = false;
  }
});

test("a pop-out leaves the menu alone", () =>
  full(
    async () => {
      assert.equal(menu, null);
      assert.ok(!$("[data-full-menu]"));
      await press("[data-title-open-as='page']");
      assert.equal(menu, "hidden");
      await press("[data-title-open-as='popout']");
      assert.equal(menu, null);
    },
    { openTitlesAs: "popout", _openTitlesAsV2: true },
  ));

test("Esc and a press on the page put the menu away before they do anything else", () =>
  full(async () => {
    assert.equal(consumeBack(), false, "with the menu away, Esc leaves the title");
    await press("[data-full-menu]");
    await act(async () => assert.equal(consumeBack(), true));
    assert.equal(menu, "hidden");
    assert.equal(consumeBack(), false);
    await press("[data-full-menu]");
    await act(
      async () =>
        void $("[data-inside]")!.dispatchEvent(new Event("pointerdown", { bubbles: true })),
    );
    assert.equal(menu, "hidden");
    assert.deepEqual(stack.went, []);
    await press("[data-full-back]");
    assert.deepEqual(stack.went, ["back"]);
  }));

test("episodes are a row of cards; another layout there is for this title and is not saved", () =>
  full(
    async () => {
      assert.equal(layout[0], "strip");
      await act(async () => layout[1]("grid"));
      assert.equal(layout[0], "grid");
      assert.equal(people.chosen.settings.episodeLayout, "list");
      await press("[data-title-open-as='popout']");
      assert.equal(layout[0], "list");
      await act(async () => layout[1]("grid"));
      assert.equal(people.chosen.settings.episodeLayout, "grid", "the pop-out saves as before");
    },
    { episodeLayout: "list" },
  ));

const hero = (more: object) => (
  <FullTitleHero
    title="Made up"
    loading={false}
    wide={[]}
    facts={["2024", null, "Drama"]}
    actions={null}
    menu={[]}
    row
    {...more}
  />
);
const art = () => [...document.querySelectorAll<HTMLImageElement>(".studio-full-art img")];
const loaded = (img: HTMLImageElement, wide: number, high: number) =>
  act(async () => {
    Object.defineProperty(img, "naturalWidth", { value: wide, configurable: true });
    Object.defineProperty(img, "naturalHeight", { value: high, configurable: true });
    img.dispatchEvent(new Event("load"));
  });

test("a small or broken wide picture gives way, and a poster is never stretched", async () => {
  twoPeople("Pier");
  const poster = "https://image.tmdb.org/t/p/w500/up.jpg";
  const close = await mount(
    hero({
      poster,
      wide: [
        "https://image.tmdb.org/t/p/original/up.jpg",
        "https://made.up/small.jpg",
        "https://made.up/gone.jpg",
      ],
    }),
  );
  try {
    assert.deepEqual(
      art().map((x) => x.src),
      ["https://made.up/small.jpg"],
      "the poster under another size is still the poster",
    );
    assert.ok(!$("[data-studio-full-poster]"));
    await loaded(art()[0], 300, 169);
    assert.deepEqual(
      art().map((x) => x.src),
      ["https://made.up/gone.jpg"],
    );
    await act(async () => void art()[0].dispatchEvent(new Event("error")));
    assert.equal(art().length, 0);
    assert.equal(document.querySelectorAll("[data-studio-full-poster]").length, 1);
    assert.equal($<HTMLImageElement>("[data-studio-full-poster]")!.src, poster);
  } finally {
    await close();
  }
});

test("a title that is still loading doesn't show its poster large and then swap it", async () => {
  twoPeople("Pier");
  const close = await mount(hero({ poster: "https://made.up/up.jpg", loading: true }));
  try {
    assert.ok(!$("[data-studio-full-poster]"));
  } finally {
    await close();
  }
});

test("the line under an episode reads its length from a number or from words", async () => {
  twoPeople("Pier");
  const close = await mount(
    <>
      <FullEpisodeLine number={1} title="A" runtime={24} />
      <FullEpisodeLine number={2} title="B" runtime="51 min" />
      <FullEpisodeLine number={3} title="C" runtime="" />
    </>,
  );
  try {
    assert.deepEqual(
      [...document.querySelectorAll(".studio-full-time")].map((x) => x.textContent),
      ["24 min", "51 min"],
    );
  } finally {
    await close();
  }
});

test("a film's row takes the first part that has titles and that the user has not hidden", () => {
  localStorage.clear();
  const [a, b] = [[meta], [{ ...meta, id: "tt2" }]];
  assert.equal(pickRelatedRow([["moreLikeThis", a]], false)?.key, "moreLikeThis");
  assert.equal(
    pickRelatedRow(
      [
        ["moreLikeThis", []],
        ["similar", b],
      ],
      false,
    )?.key,
    "similar",
  );
  assert.equal(pickRelatedRow([["similar", undefined]], false), null);
  assert.deepEqual(pickRelatedRow([["similar", undefined]], true), { items: [] });
  saveDetailCustomization({ ...loadDetailCustomization(), hidden: ["moreLikeThis"] });
  assert.equal(
    pickRelatedRow(
      [
        ["moreLikeThis", a],
        ["similar", b],
      ],
      false,
    )?.key,
    "similar",
  );
  localStorage.clear();
});

test("the row starts at the next episode and the page itself stays at its picture", async () => {
  const { useEpisodeAutoScroll } = await import("../src/views/detail/use-episode-auto-scroll.ts");
  const { FullTitleProvider } = await import("../src/views/detail/studio/full-title.tsx");
  const at = (left: number, top: number) => () =>
    ({ left, top, right: left + 290, bottom: top + 200, width: 290, height: 200 }) as DOMRect;
  function List() {
    const scrollRef = React.useRef<HTMLElement | null>(null);
    useEpisodeAutoScroll({
      scrollRef,
      scopeKey: "tt1",
      seasonKey: "1",
      target: { episode: 9, first: false },
      ready: true,
    });
    return (
      <main ref={scrollRef}>
        <div className="overflow-x-auto">
          <div data-ep={9} ref={(el) => void (el && (el.getBoundingClientRect = at(2400, 1300)))} />
        </div>
      </main>
    );
  }
  const still = class {
    observe() {}
    disconnect() {}
  };
  Object.assign(globalThis, { ResizeObserver: still, MutationObserver: still });
  // Off in Settings: there it is about the page moving, which it doesn't do here.
  twoPeople("Pier", { episodeAutoScroll: false });
  for (const full of [true, false]) {
    const close = await mount(
      <FullTitleProvider full={full}>
        <List />
      </FullTitleProvider>,
    );
    try {
      await people.wait(80);
      const moved = [$("main")!.scrollTop, $(".overflow-x-auto")!.scrollLeft > 0];
      assert.deepEqual(moved, [0, full]);
    } finally {
      await close();
    }
  }
});

test("a pressed tab stays marked until the person scrolls, also when its part can't reach the top", async () => {
  const { FullTabs } = await import("../src/views/detail/studio/full-title-hero.tsx");
  twoPeople("Pier");
  const tabs = [
    { id: "episodes", label: "Episodes" },
    { id: "details", label: "Details", target: "#details" },
    { id: "cast", label: "Cast", target: "#cast" },
  ];
  // Both parts are in view at the very end of the page, side by side.
  const place = (el: HTMLElement | null) =>
    void (el && (el.getBoundingClientRect = () => ({ top: 300, bottom: 500 }) as DOMRect));
  function Page() {
    const scrollRef = React.useRef<HTMLElement | null>(null);
    const [tab, setTab] = React.useState("episodes");
    return (
      <main
        ref={(el) => {
          scrollRef.current = el;
          if (el) el.scrollTo = (() => {}) as never;
          if (el) el.getBoundingClientRect = () => ({ top: 0, bottom: 1000 }) as DOMRect;
          if (el) Object.defineProperty(el, "clientHeight", { value: 1000, configurable: true });
        }}
      >
        <FullTabs tabs={tabs} value={tab} onChange={setTab} label="Parts" scrollRef={scrollRef} />
        <div id="details" ref={place} />
        <div id="cast" ref={place} />
      </main>
    );
  }
  const close = await mount(<Page />);
  const marked = () => $("[aria-current]")!.dataset.tabId;
  try {
    await press("[data-tab-id='cast']");
    // The page is still gliding there.
    await act(async () => {
      $("main")!.dispatchEvent(new Event("scroll"));
      await people.wait(60);
    });
    assert.equal(marked(), "cast");
    await act(async () => {
      $("main")!.dispatchEvent(new Event("wheel"));
      $("main")!.dispatchEvent(new Event("scroll"));
      await people.wait(60);
    });
    assert.equal(marked(), "details", "after scrolling, the part in view is marked");
  } finally {
    await close();
  }
});

test("a row moving sideways doesn't count as the page having scrolled", () =>
  full(async () => {
    const solid = () => $("[data-full-title-bar]")!.hasAttribute("data-solid");
    const scroll = (el: Element, top: number) =>
      act(async () => {
        el.scrollTop = top;
        el.dispatchEvent(new Event("scroll"));
      });
    await scroll($("main")!, 200);
    assert.equal(solid(), true);
    const row = $("main")!.appendChild(document.createElement("div"));
    await scroll(row, 0);
    assert.equal(solid(), true);
    row.remove();
    await scroll($("main")!, 0);
    assert.equal(solid(), false);
    // A little scrolled, only the picture is behind the buttons and nothing has to fade.
    const text = $("main")!.appendChild(document.createElement("div"));
    text.className = "studio-full-text";
    for (const [top, want] of [
      [200, false],
      [60, true],
    ] as const) {
      text.getBoundingClientRect = () => ({ top }) as DOMRect;
      await scroll($("main")!, 220);
      assert.equal(solid(), want);
    }
    text.remove();
  }));

test("the preview of an episode opens inside the window, whole, and goes when the row moves", async () => {
  const { EpisodeGridCard } = await import("../src/views/detail/episode-grid-card.tsx");
  const { FullTitleProvider } = await import("../src/views/detail/studio/full-title.tsx");
  twoPeople("Pier");
  const g = {
    key: "a",
    number: 1,
    season: 1,
    title: "Platform Two",
    stills: [],
    runtime: 24,
    airDate: null,
    overview: "Ren takes the early shift.",
    upcoming: false,
    play() {},
  };
  const still = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  Object.assign(globalThis, { ResizeObserver: still, IntersectionObserver: still });
  const proto = HTMLElement.prototype;
  const heightWas = Object.getOwnPropertyDescriptor(proto, "offsetHeight")!;
  Object.defineProperty(proto, "offsetHeight", { value: 360, configurable: true });
  const close = await mount(
    <FullTitleProvider full>
      <div className="overflow-x-auto">
        <EpisodeGridCard
          meta={meta}
          g={g as never}
          progress={{ ratio: 0, watched: false } as never}
        />
      </div>
    </FullTitleProvider>,
  );
  try {
    const card = $("[data-ep]")!.parentElement!;
    const foot = window.innerHeight;
    card.getBoundingClientRect = () =>
      ({ left: 40, top: foot - 210, width: 290, height: 205 }) as DOMRect;
    const over = () =>
      act(async () => {
        card.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
        await people.wait(300);
      });
    await over();
    const preview = $("[data-full-preview]");
    assert.ok(preview, "it opens outside the row, which would cut it off");
    assert.ok(!preview.closest(".overflow-x-auto"));
    // 8 px of its own around the card, and 8 px of air under it.
    assert.equal(preview.style.top, `${foot - 360}px`);
    assert.equal(preview.style.left, "40px");
    await act(async () => void $(".overflow-x-auto")!.dispatchEvent(new Event("scroll")));
    assert.ok(!$("[data-full-preview]"));
  } finally {
    await close();
    Object.defineProperty(proto, "offsetHeight", heightWas);
  }
});

test("a menu at the top brings its own Back, so the title doesn't show a second one", () =>
  full(
    async () => {
      assert.ok($("[data-full-back]"));
      await press("[data-full-menu]");
      assert.equal($("[data-full-title-bar]")!.dataset.menu, "top");
      assert.ok(!$("[data-full-back]"));
      await press("[data-full-menu]");
      assert.ok($("[data-full-back]"));
    },
    { theme: { ...DEFAULT_THEME, menuPosition: "top" } },
  ));

test("what stands over the whole app also stands over a full screen title", async () => {
  const { readFileSync } = await import("node:fs");
  const layer = (file: string) => {
    const at = [
      ...readFileSync(`src/${file}`, "utf8").matchAll(/"[^"]*\bfixed\b[^"]* z-\[?(\d+)\]?[^"]*"/g),
    ];
    assert.ok(at.length > 0, file);
    return Math.min(...at.map((one) => Number(one[1])));
  };
  await full(async () => {
    const page = Number(/ z-\[?(\d+)/.exec($("[data-studio-title-root]")!.className)![1]);
    for (const over of [
      "chrome/offline-banner.tsx",
      "components/assistant/assistant-panel.tsx",
      "components/assistant/assistant-page.tsx",
      "components/together-chat-toast.tsx",
    ])
      assert.ok(layer(over) > page, `${over}: ${layer(over)} over ${page}`);
  });
});

test("the Assistant's own page brings the menu back, its side panel leaves the title as it is", () =>
  full(async () => {
    try {
      await act(async () => setAssistantMode("panel"));
      assert.equal(menu, "hidden");
      assert.ok($("[data-full-title-bar][data-beside-panel]"), "Pop-out moves out from under it");
      await act(async () => setAssistantMode("page"));
      assert.equal(menu, null, "the page has room for the menu and the window buttons");
      await act(async () => setAssistantMode("closed"));
      assert.equal(menu, "hidden");
      assert.ok(!$("[data-beside-panel]"));
    } finally {
      await act(async () => setAssistantMode("closed"));
    }
  }));

test("a hidden episode name is not in the tooltip either", async () => {
  twoPeople("Pier");
  const line = (title: boolean) => (
    <FullEpisodeLine number={3} title="Who did it" spoiler={{ title } as never} onPlay={() => {}} />
  );
  let close = await mount(line(true));
  assert.ok(!$(".studio-full-name")!.title);
  await close();
  close = await mount(line(false));
  assert.equal($(".studio-full-name")!.title, "Who did it");
  await close();
});

test("season stories go under the row of episodes, and the row's own line stays first", async () => {
  const { readFileSync } = await import("node:fs");
  const css = readFileSync("src/views/detail/studio/studio-detail.css", "utf8");
  const moved = /([^{}]*\[data-episodes\][^{}]*)\{\s*order: 5;/.exec(css)![1];
  const selector = moved.replace(/\/\*[^]*?\*\//g, "").trim();
  const anchor = (file: string) =>
    /\sdata-scroll-anchor="([^"]+)"/.exec(readFileSync(`src/views/detail/${file}`, "utf8"))![1];
  const box = document.createElement("div");
  box.className = "studio-title-page";
  for (const kind of ["data-episodes", "data-anime-episodes"]) {
    box.innerHTML = `<div ${kind}><section data-scroll-anchor="${anchor("season-explorer.tsx")}"></section><div data-scroll-anchor="detail-episodes"></div><div></div></div>`;
    const [stories, line, row] = box.firstElementChild!.children;
    assert.ok(stories.matches(selector), kind);
    assert.ok(!line.matches(selector) && !row.matches(selector));
    // With the season stories off the episodes' own line is the first.
    stories.remove();
    assert.ok(!line.matches(selector));
  }
});

test("the actors' tab has the word for actors, not the one for sending to a TV", async () => {
  const { readFileSync, readdirSync } = await import("node:fs");
  const all = readdirSync("src/lib/i18n/locales").filter((name) => /^[a-z]{2}\.ts$/.test(name));
  assert.equal(all.length, 16);
  for (const file of all) {
    const words = (await import(`../src/lib/i18n/locales/${file}`)).default;
    assert.ok(words["detail.cast"], file);
    // These have one word for actors and another for sending; the player's button has "Cast".
    if (/^(ar|pt|ru|zh)/.test(file)) assert.notEqual(words["detail.cast"], words.Cast, file);
  }
  const { default: ar } = await import("../src/lib/i18n/locales/ar.ts");
  assert.equal(ar["detail.cast"], "طاقم العمل");
  assert.doesNotMatch(readFileSync("src/views/detail.tsx", "utf8"), /t\("Cast"\)/);
});

test("no Episodes tab without episodes, and it stays while they are being fetched", () => {
  const none = { loading: false, anime: 0, franchise: 0, seasons: [], videos: 0 };
  assert.equal(hasEpisodes(none), false);
  assert.equal(hasEpisodes({ ...none, loading: true }), true);
  assert.equal(hasEpisodes({ ...none, seasons: [{ episodeCount: 0 }] }), false, "announced only");
  assert.equal(hasEpisodes({ ...none, seasons: [{ episodeCount: 0 }], videos: 3 }), true);
  assert.equal(hasEpisodes({ ...none, seasons: [{}] }), true, "a season of unknown length");
  assert.equal(hasEpisodes({ ...none, seasons: [{ episodeCount: 8 }] }), true);
  assert.equal(hasEpisodes({ ...none, videos: 3 }), true);
  assert.equal(hasEpisodes({ ...none, anime: 12 }), true);
});
