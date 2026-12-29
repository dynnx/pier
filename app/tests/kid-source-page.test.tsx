// In a child's profile the source page has no way around the protection and the grown-up's limits
// (BUG 726): not in the computer's layouts, not in the TV layout.
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
import type { Meta } from "../src/lib/cinemeta.ts";
import "./_indexeddb-stub.ts";
import { act, mount, now, open, twoPeople, wait } from "./helpers/two-people.tsx";

registerHooks({
  resolve: (name, context, next) =>
    name.endsWith(".css?inline")
      ? { url: "data:text/javascript,export default ''", shortCircuit: true }
      : next(name.endsWith(".helpers") ? `${name}.ts` : name, context),
});
globalThis.self ??= window;
const canvas = new Proxy({}, { get: () => () => ({ data: [] }), set: () => true });
window.HTMLCanvasElement.prototype.getContext = () => canvas as never;
window.Element.prototype.scrollTo = () => {};
globalThis.ResizeObserver ??= globalThis.IntersectionObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as never;

/** Two stores the stand-in can't hold: they get no answer. */
const { open: openStub } = globalThis.indexedDB;
globalThis.indexedDB = {
  open: (name: string) => {
    if (name === "harbor-media-cache") throw new Error("nothing is kept here");
    return name === "harbor-media-servers" ? {} : openStub(name);
  },
} as never;

const HIDDEN = "Paper.Boats.2011.1080p.HDCAM.x264-ROW";
const GOOD = "Paper.Boats.2011.1080p.BluRay.x264-TWO";
const MANIFEST = {
  ...{ id: "films.example", name: "Example films", version: "1.0.0", catalogs: [] },
  ...{ types: ["movie"], resources: ["stream"], idPrefixes: ["tt"] },
};
let sent: string[] = [];
/** The sources as torrents, which only debrid could play. */
let asTorrents = false;
/** An add-on that takes its time; `null` when there is none. */
let slow: Promise<void> | null = null;
/** Sources whose own words name the add-on, a service and who shares them; `null` when plain. */
let loud: object[] | null = null;
globalThis.fetch = window.fetch = (async (input: unknown) => {
  const { hostname, pathname } = new URL(input instanceof Request ? input.url : String(input));
  if (hostname === "slow.example" && pathname.endsWith("/manifest.json"))
    return Response.json({ ...MANIFEST, id: "slow.example", name: "Slow films" });
  if (hostname === "slow.example") {
    await slow;
    const title = "Paper.Boats.2011.720p.WEB-DL.x264-SLOW";
    const behaviorHints = { filename: `${title}.mkv`, videoSize: 2e9 };
    const url = `https://slow.example/${title}.mkv`;
    return Response.json({ streams: [{ name: "Slow films", title, url, behaviorHints }] });
  }
  if (pathname.endsWith("/manifest.json")) return Response.json(MANIFEST);
  if (loud && hostname === "films.example" && pathname.startsWith("/stream/"))
    return Response.json({ streams: loud });
  if (hostname === "films.example" && pathname.startsWith("/stream/"))
    return Response.json({
      streams: sent.map((title) => ({
        name: "Example films",
        title,
        ...(asTorrents
          ? { infoHash: "ab".repeat(20) }
          : { url: `https://films.example/${title}.mkv` }),
        behaviorHints: { filename: `${title}.mkv`, videoSize: 4e9 },
      })),
    });
  if (pathname.includes("/find/tt901"))
    return Response.json({ movie_results: [{ id: 901 }], tv_results: [] });
  if (pathname.endsWith("/movie/901"))
    return Response.json({
      ...{ id: 901, title: "Paper Boats", imdb_id: "tt901", release_date: "2011-01-01" },
      release_dates: {
        results: [{ iso_3166_1: "US", release_dates: [{ certification: "G" }] }],
      },
    });
  return Response.json({}, { status: 404 });
}) as typeof fetch;

const { installFromUrl } = await import("../src/lib/addon-store.ts");
const { AuthProvider } = await import("../src/lib/auth.tsx");
const { TogetherProvider } = await import("../src/lib/together/provider.tsx");
const { ViewProvider } = await import("../src/lib/view.tsx");
const { DebridStopModal } = await import("../src/components/debrid-stop-modal.tsx");
const { answerDebridStop } = await import("../src/lib/debrid/stop-prompt.ts");
const { PlayPicker } = await import("../src/views/play-picker.tsx");
const { BpStreams } = await import("../src/views/big-picture/bp-streams.tsx");
const { DEFAULT_KID } = await import("../src/lib/profiles.tsx");
const { hashProfilePassword } = await import("../src/lib/profile-password.ts");
const { SHARED_KEY } = await import("../src/lib/settings/profile-store.ts");
const { clearPickerCache } = await import("../src/lib/picker-cache.ts");

const FILM = {
  ...{ id: "tt901", type: "movie", name: "Paper Boats", releaseInfo: "2011" },
} as Meta;
const OFF = /Turn off the filter/;
const NONE = "None of these can be played here. Ask a grown-up.";
const AROUND =
  /Show everything|Search wider|sources? hidden|found across|after filtering|Pier dropped/;
const shown = () => document.getElementById("root")!.textContent ?? "";
const button = (label: RegExp) =>
  [...document.querySelectorAll("button")].find((one) => label.test(one.textContent ?? ""));
const shownAll = () => document.body.textContent ?? "";
/** Set by a grown-up from their own profile. */
const givePin = async (id: string, pin: string) => {
  const parentPinHash = await hashProfilePassword(pin);
  await open("Alex");
  await act(async () => now.updateProfile(id, { kid: { ...DEFAULT_KID, parentPinHash } }));
  await open("Sam");
  await wait(400);
};
const press = async (label: RegExp, after = 400) => {
  const found = button(label);
  assert.ok(found !== undefined, `no button ${label} in: ${shown()}`);
  await act(async () => found.click());
  await wait(after);
};

const PAGES = {
  "the computer's modern list": { pickerLayout: "modern" },
  "the computer's classic list": { pickerLayout: "stremio" },
  "the TV layout": null,
} as const;

for (const [name, look] of Object.entries(PAGES)) {
  /** The page as it is drawn when somebody opens it: what was found before is kept. */
  const draw = (intent?: "download", auto = false) =>
    mount(
      <AuthProvider>
        <TogetherProvider>
          <ViewProvider>
            <DebridStopModal />
            {look ? (
              <PlayPicker meta={FILM} intent={intent} autoPlay={auto} />
            ) : (
              <BpStreams meta={FILM} intent={intent} autoPlay={auto} onClose={() => {}} />
            )}
          </ViewProvider>
        </TogetherProvider>
      </AuthProvider>,
    );
  const begin = async (more: object = {}, download = false, auto = false) => {
    clearPickerCache();
    twoPeople("Pier", {
      ...{ tmdbKey: "key", rdKey: "key", streamHideCinema: true, streamFilterLevel: "strict" },
      ...{ instantPlaybackPreparation: false, autoPlay: false },
      ...look,
      ...more,
    });
    await installFromUrl("https://films.example/manifest.json");
    if (slow) await installFromUrl("https://slow.example/manifest.json");
    const close = await draw(download ? "download" : undefined, auto);
    await act(async () => now.updateProfile("sam", { shareStremioWith: "alex" }));
    await wait(400);
    return close;
  };

  test(`${name}: with everything hidden a child is told to ask, with no way around`, async () => {
    sent = [HIDDEN];
    const close = await begin();
    try {
      assert.match(shown(), AROUND, "a grown-up keeps the buttons");
      assert.ok(!shown().includes(NONE));
      await open("Sam");
      await wait(400);
      assert.ok(shown().includes(NONE), shown());
      assert.doesNotMatch(shown(), AROUND);
      assert.ok(!shown().includes("HDCAM"));
    } finally {
      await close();
    }
  });

  test(`${name}: what a grown-up opened up is shut again for the child`, async () => {
    sent = [HIDDEN];
    const close = await begin();
    try {
      if (!button(/Show everything/)) await press(/hidden/);
      await press(/Show everything/);
      assert.ok(shown().includes("HDCAM"), shown());
      await open("Sam");
      await wait(400);
      assert.ok(shown().includes(NONE), shown());
      assert.ok(!shown().includes("HDCAM"));
    } finally {
      await close();
    }
  });

  test(`${name}: a child sees what may play, and not that something was hidden`, async () => {
    sent = [GOOD, HIDDEN];
    const close = await begin();
    try {
      if (look) assert.match(shown(), AROUND);
      await open("Sam");
      await wait(400);
      assert.ok(!shown().includes(NONE));
      assert.ok(shown().includes("1080p"), shown());
      assert.doesNotMatch(shown(), AROUND);
      assert.ok(!shown().includes("HDCAM"));
    } finally {
      await close();
    }
  });

  test(`${name}: a child's download goes by the limits too`, async () => {
    sent = [HIDDEN];
    const close = await begin({}, true);
    try {
      if (look) assert.ok(shown().includes("HDCAM"), "a grown-up's download list shows all");
      await open("Sam");
      await wait(400);
      assert.ok(shown().includes(NONE), shown());
      assert.ok(!shown().includes("HDCAM"));
    } finally {
      await close();
    }
  });

  test(`${name}: a filter a grown-up saved stays on for a child, even if nothing is left`, async () => {
    sent = [GOOD];
    const saved = { id: "f", name: "Only 4K", resolution: ["4K"] };
    const close = await begin({ customStreamFilters: [saved], activeStreamFilterId: "f" });
    try {
      assert.ok(shown().includes("1080p"), "a grown-up gets all of them, with a notice");
      await open("Sam");
      await wait(400);
      assert.ok(shown().includes(NONE), shown());
      assert.doesNotMatch(shown(), AROUND);
      assert.doesNotMatch(shown(), /Only 4K/);
    } finally {
      await close();
    }
  });

  test(`${name}: a grown-up turns that filter off there, for this child only`, async () => {
    sent = [GOOD, HIDDEN];
    const saved = { id: "f", name: "Only 4K", resolution: ["4K"] };
    const close = await begin({ customStreamFilters: [saved], activeStreamFilterId: "f" });
    try {
      assert.ok(button(OFF) === undefined, "a grown-up has the notice for it");
      await open("Sam");
      await wait(400);
      await press(OFF);
      assert.match(shownAll(), /Ask a grown-up to switch profiles/, "without a parent PIN");
      await act(async () => {
        document.querySelector<HTMLElement>("[role=dialog] [aria-label=Cancel]")!.click();
      });
      await givePin("sam", "2468");
      await press(OFF);
      for (const digit of "1111") await press(new RegExp(`^${digit}$`), 60);
      assert.match(shownAll(), /Wrong PIN/);
      const pin = document.querySelector("[data-bp-overlay]:has([aria-label=PIN])")!;
      assert.match(pin.className, /z-\[9001\]/, "in front of the TV's page");
      assert.ok(shown().includes(NONE));
      for (const digit of "2468") await press(new RegExp(`^${digit}$`), 60);
      await wait(500);
      assert.ok(!shown().includes(NONE), shown());
      assert.ok(shown().includes("1080p"), shown());
      assert.ok(!shownAll().includes("Grown-ups only"));
      assert.ok(!shown().includes("HDCAM"), "the other limits stay");
      assert.equal(JSON.parse(localStorage.getItem(SHARED_KEY)!).activeStreamFilterId, "f");
    } finally {
      await close();
    }
  });

  test(`${name}: a list found before a filter is turned on or off is not shown again`, async () => {
    sent = [GOOD];
    const saved = { id: "f", name: "Only 4K", resolution: ["4K"] };
    const choose = (chosen: object) =>
      localStorage.setItem("harbor.kids.source-filter.v1", JSON.stringify(chosen));
    const close = await begin({ customStreamFilters: [saved] });
    await open("Sam");
    await wait(400);
    assert.ok(shown().includes("1080p"), shown());
    await close();
    for (const on of [true, false, true]) {
      choose(on ? { sam: "f" } : {});
      const again = await draw();
      try {
        await wait(400);
        assert.equal(shown().includes(NONE), on, shown());
        assert.equal(shown().includes("1080p"), !on, shown());
      } finally {
        await again();
      }
    }
  });

  test(`${name}: with something else in the way there is no such button`, async () => {
    sent = [HIDDEN];
    const saved = { id: "f", name: "Only 4K", resolution: ["4K"] };
    const close = await begin({ customStreamFilters: [saved], activeStreamFilterId: "f" });
    try {
      await open("Sam");
      await wait(400);
      assert.ok(shown().includes(NONE), shown());
      assert.ok(button(OFF) === undefined);
    } finally {
      await close();
    }
  });

  test(`${name}: a child can't switch that filter off or make one`, async () => {
    sent = [GOOD, GOOD.replace("1080p", "2160p")];
    const saved = { id: "f", name: "Only 4K", resolution: ["4K"] };
    const close = await begin({ customStreamFilters: [saved], activeStreamFilterId: "f" });
    try {
      assert.match(shown(), /Only 4K/);
      await open("Sam");
      await wait(400);
      assert.ok(!shown().includes(NONE));
      assert.doesNotMatch(shown(), /Only 4K|1080p|Create a custom filter/);
      const labels = [...document.querySelectorAll("button")].map((one) => one.ariaLabel ?? "");
      assert.ok(!labels.some((label) => /custom filter|New filter/.test(label)));
    } finally {
      await close();
    }
  });

  test(`${name}: starting by itself also ends at that page for a child`, async () => {
    sent = [HIDDEN];
    const close = await begin({}, false, true);
    try {
      assert.ok(!shown().includes(NONE));
      await open("Sam");
      await wait(400);
      assert.ok(shown().includes(NONE), shown());
      assert.doesNotMatch(shown(), /working stream|Browse|Report a bug/);
    } finally {
      await close();
    }
  });

  test(`${name}: when debrid is why nothing starts, a child is only told to ask (BUG 747)`, async () => {
    sent = [GOOD];
    asTorrents = true;
    const close = await begin({}, false, true);
    const dialog = () =>
      [...document.querySelectorAll("[role=dialog]")].find((one) =>
        one.querySelector("h2")?.textContent?.startsWith("This can't be played"),
      );
    const labels = () => [...dialog()!.querySelectorAll("button")].map((one) => one.textContent);
    try {
      await wait(600);
      assert.match(shownAll(), /debrid/i, "a grown-up reads why");
      await act(async () => answerDebridStop("close"));
      await close();
      await open("Sam");
      const again = await draw(undefined, true);
      try {
        await wait(1000);
        assert.ok(
          shownAll().includes("This can't be played right now. Ask a grown-up."),
          shownAll(),
        );
        assert.doesNotMatch(dialog()!.textContent ?? "", /debrid|key|sign|IP address/i);
        assert.equal(labels().at(-1), "Back");
        await act(async () => answerDebridStop("back"));
      } finally {
        await again();
      }
    } finally {
      asTorrents = false;
    }
  });

  test(`${name}: while sources load a child reads no add-on's name and no count of them (BUG 757)`, async () => {
    const waits = /Slow films|Waiting for|\d+ add-?ons? loading|Searching|Looking for sources/;
    // The modern list and the TV show the add-ons beside the sources; the classic list in a menu.
    const lists = () =>
      /Every add-on|Add-on(All|Example)/.test(shown()) || button(/^.?All$/) !== undefined;
    for (const [found, download, words] of [
      [[GOOD], false, "Looking for more…"],
      [[], false, "Opening…"],
      [[], true, "Looking for files…"],
      [[GOOD], true, "Looking for files…"],
    ] as const) {
      let answer = () => {};
      slow = new Promise((done) => (answer = done));
      sent = [...found];
      let close = await begin({}, download);
      try {
        assert.match(shown(), waits, "a grown-up reads what is waited for");
        await close();
        await open("Sam");
        clearPickerCache();
        close = await draw(download ? "download" : undefined);
        await wait(400);
        assert.ok(shown().includes(words), `${words} in: ${shown()}`);
        assert.doesNotMatch(shown(), waits);
        await act(async () => answer());
        await wait(600);
        assert.ok(!shown().includes(words), shown());
        assert.ok(shown().includes("720p · WEB-DL"), shown());
        if (look || !download) assert.ok(!lists(), shown());
        await open("Alex");
        await wait(400);
        if (found.length && !download) assert.ok(lists(), `a grown-up keeps the list: ${shown()}`);
      } finally {
        answer();
        slow = null;
        await close();
      }
    }
  });

  test(`${name}: a source tells a child its quality and kind, not who it comes from (BUG 757, 801)`, async () => {
    const service =
      /Example films|films\.example|\[?RD\+|Real-?Debrid|TorBoard|\b88\b|seed|P2P|Cached|add-?on order|Availability|Plex/i;
    const words = "Example films [RD+] TorBoard\n👤 88 💾 4 GB ⚙️ TorBoard";
    loud = [
      {
        ...{ name: "[RD+] Example films\n1080p", title: words, description: words },
        url: "https://films.example/one.mkv",
        behaviorHints: { filename: `${GOOD}.mkv`, videoSize: 4e9 },
      },
      // No file name: what the add-on wrote is all there is.
      { name: "[RD+] Example films 720p", title: words, url: "https://films.example/two.mkv" },
    ];
    const close = await begin({ streamFilterLevel: "off", sourceSort: "seeders-desc" });
    const labels = () =>
      [...document.querySelectorAll("#root [aria-label], #root [title], #root img")]
        .map((one) => ["aria-label", "title", "alt"].map((key) => one.getAttribute(key)).join(" "))
        .join("\n");
    try {
      assert.match(shown(), service, "a grown-up reads where a source comes from");
      if (look?.pickerLayout === "stremio") assert.match(shown(), /Most seeders/);
      await open("Sam");
      await wait(400);
      assert.match(shown(), /1080p · Blu-ray/, shown());
      assert.match(shown(), /3\.73 GB|4 GB|3\.7 GB/, shown());
      if (look?.pickerLayout === "modern")
        assert.match(shown(), /Pier's pick is \W*Blu-ray\W* in \W*1080p/, shown());
      const file = /Paper\.Boats|x264|TWO|\.mkv/;
      assert.doesNotMatch(shown(), file);
      assert.doesNotMatch(labels(), file);
      assert.doesNotMatch(shown(), service);
      assert.doesNotMatch(labels(), service);
      assert.match(shown(), /Instant/);
      await open("Alex");
      await wait(400);
      assert.match(shown(), service);
      if (look?.pickerLayout === "modern")
        assert.match(shown() + labels(), /Paper\.Boats|TWO/, "a grown-up reads it as before");
    } finally {
      loud = null;
      await close();
    }
  });

  test(`${name}: an empty list tells a child nothing about add-ons or debrid (BUG 757)`, async () => {
    sent = [];
    for (const rdKey of ["key", ""])
      for (const download of [false, true]) {
        const close = await begin({ rdKey }, download);
        try {
          await open("Sam");
          await wait(400);
          assert.match(shown(), /Ask a grown-up/);
          assert.doesNotMatch(shown(), /add-?ons|Films|debrid|stream|Settings/i);
        } finally {
          await close();
        }
      }
  });
}

test("an episode's sources in the player say no more to a child either (BUG 757)", async () => {
  const { StreamsView } = await import("../src/components/player/episode-panel/streams-view.tsx");
  const episode = { season: 1, episode: 2, name: "Low Tide" } as never;
  const none = () => {};
  for (const intent of ["play", "download"] as const)
    for (const found of [[], [GOOD]]) {
      sent = found;
      clearPickerCache();
      twoPeople("Pier", { tmdbKey: "key", rdKey: "key", streamFilterLevel: "off" });
      await installFromUrl("https://films.example/manifest.json");
      const close = await mount(
        <AuthProvider>
          <TogetherProvider>
            <ViewProvider>
              <StreamsView
                {...{ episode, intent, onBack: none, onClose: none, onPick: none }}
                meta={{ ...FILM, type: "series" }}
              />
            </ViewProvider>
          </TogetherProvider>
        </AuthProvider>,
      );
      try {
        await act(async () => now.updateProfile("sam", { shareStremioWith: "alex" }));
        await wait(400);
        const told = found.length ? /across 1 add-ons/ : /No sources found for this episode\./;
        assert.match(shown(), told);
        await open("Sam");
        await wait(400);
        assert.doesNotMatch(shown(), /add-?ons|No sources/);
        const can = intent === "play" ? "played" : "downloaded";
        if (!found.length)
          assert.ok(shown().includes(`This can't be ${can} right now. Ask a grown-up.`), shown());
      } finally {
        await close();
      }
    }
});

test("the player and the downloads name no server, service or add-on to a child (BUG 757)", async () => {
  const lines = await import("../src/lib/player/child-lines.ts");
  const film = { ...FILM, releaseInfo: "2011" };
  const subtitle = "Plex · Living Room · Direct play";
  const src = { url: "x", title: film.name, meta: film, subtitle, homeServer: {} } as never;
  const row = { url: "x", title: "", meta: film, streamRef: { title: "[RD+] Films" } } as never;
  twoPeople("Pier", {});
  const close = await mount(<div />);
  try {
    assert.equal(lines.playerSubtitle(src), subtitle);
    assert.equal(lines.playerReleaseName(row), "[RD+] Films");
    assert.equal(lines.downloadLabel("[RD+] Films"), "[RD+] Films");
    await open("Sam");
    assert.equal(lines.playerSubtitle(src), "2011");
    const second = { ...(src as object), episode: { season: 1, episode: 2 } } as never;
    assert.equal(lines.playerSubtitle(second), "S1 · E2");
    assert.equal(lines.playerReleaseName(row), undefined);
    assert.equal(lines.downloadLabel("[RD+] Films"), null);
    assert.equal(lines.downloadLabel("1080p WEB-DL"), "1080p WEB-DL");
    assert.equal(lines.downloadLabel("1080p HDR10 WEB-DL · Films"), "1080p HDR10 WEB-DL");
    assert.equal(lines.downloadLabel("1080p.BluRay.x264-TWO"), null);
    const file = { subtitle: "Local · Paper.mkv", streamRef: { resolvedFilename: "Paper.mkv" } };
    assert.equal(lines.playerSubtitle({ ...file, meta: film } as never), "2011");
  } finally {
    await close();
  }
});
