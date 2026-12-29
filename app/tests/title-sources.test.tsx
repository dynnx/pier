// Where titles play from, on the page of a series or a film and in Settings: which kinds there are, and why one has nothing.
import assert from "node:assert/strict";
import test from "node:test";
import { act, app, click, openFirstRun } from "./helpers/first-run-dom.tsx";

const { SourcesSection } = await import("../src/views/settings/sources-section.tsx");
const { TitleSources, titleEpisode } =
  await import("../src/views/detail/anime-source/title-sources.tsx");
const { sourcesNow, sourcesPatch } = await import("../src/lib/first-run/sources.ts");
const { isDownloadOf } = await import("../src/lib/anime-source.ts");
const { streamReason, torrentReason } = await import("../src/lib/source-reason.ts");
const open = { torrentsDisabled: false, directTorrentStream: true, neverWithoutDebrid: false };
const page = () => document.body.textContent ?? "";
const button = (text: string) =>
  [...document.querySelectorAll<HTMLElement>("button")].find((b) => b.textContent?.trim() === text);
const toggle = (label: string) =>
  [...document.querySelectorAll<HTMLElement>('[role="switch"]')].find((b) =>
    b.textContent?.startsWith(label),
  );
const settingsPage = async (
  settings: object,
  withSwitch: boolean,
  body: () => Promise<void>,
  extra: object = {},
) => {
  const { unmount } = await openFirstRun(settings, extra, {
    setup: (() => <SourcesSection withSwitch={withSwitch} />) as never,
  });
  try {
    await body();
  } finally {
    await unmount();
  }
};

test("torrents say why they can't play, and debrid makes them play whatever is switched off", () => {
  assert.equal(torrentReason(open, 0), null);
  assert.equal(torrentReason({ ...open, torrentsDisabled: true }, 0)?.fix, "torrents");
  assert.equal(torrentReason({ ...open, directTorrentStream: false }, 0)?.fix, "torrents");
  assert.equal(torrentReason({ ...open, neverWithoutDebrid: true }, 0)?.fix, "never");
  assert.equal(
    torrentReason(
      { torrentsDisabled: true, directTorrentStream: false, neverWithoutDebrid: true },
      1,
    ),
    null,
  );
});

test("a kind with nothing always has a reason, and none is given before everybody answered", () => {
  const ask = (x: object) =>
    streamReason({
      kind: "all",
      settings: open,
      debrids: 0,
      online: true,
      providers: 2,
      done: true,
      found: { torrents: 0, online: 0 },
      ...x,
    } as never);
  assert.equal(ask({ done: false }), null);
  assert.equal(ask({ providers: null }), null);
  assert.equal(ask({ providers: 0 })?.fix, "providers");
  assert.match(ask({ online: false })!.words, /No internet/);
  assert.match(ask({})!.words, /this episode/);
  assert.match(ask({ film: true })!.words, /this film/);
  assert.match(ask({ film: true, kind: "torrents" })!.words, /film as a torrent/);
  assert.equal(ask({ found: { torrents: 1, online: 0 } }), null);
  const off = { settings: { ...open, torrentsDisabled: true } };
  assert.equal(ask({ ...off, found: { torrents: 4, online: 0 } })?.fix, "torrents");
  assert.equal(ask({ ...off, found: { torrents: 4, online: 1 } }), null);
  assert.equal(ask({ ...off, kind: "torrents" })?.fix, "torrents");
  // A ready link plays whatever is switched off, and a silent provider is not an empty one.
  assert.equal(
    ask({ ...off, kind: "torrents", found: { torrents: 1, online: 0, ready: 1 } }),
    null,
  );
  assert.equal(ask({ ...off, kind: "torrents", done: false }), null);
  assert.match(ask({ unreached: true })!.words, /didn't answer/);
  assert.match(ask({ unreached: true, providers: 0 })!.words, /didn't answer/);
  assert.equal(ask({ ...off, kind: "online", found: { torrents: 0, online: 1 } }), null);
});

test("a saved film belongs to the film, a saved episode does not", () => {
  const film = { metaId: "tt9" };
  const episode = { metaId: "tt9", season: 1, episode: 2 };
  assert.equal(isDownloadOf(film as never, ["tt9"], undefined), true);
  assert.equal(isDownloadOf(episode as never, ["tt9"], undefined), false);
  assert.equal(isDownloadOf(episode as never, ["tt9"], { season: 1, episode: 2 } as never), true);
  assert.equal(isDownloadOf(film as never, ["tt9"], { season: 1, episode: 2 } as never), false);
});

test("Settings has a check for each kind, and one always stays on", () =>
  settingsPage({ torrentsDisabled: false }, true, async () => {
    for (const name of ["Local library", "Torrent streaming", "Online streaming"])
      assert.equal(toggle(name)?.getAttribute("aria-checked"), "true", name);
    await click(toggle("Torrent streaming"));
    await click(toggle("Local library"));
    assert.deepEqual(app.settings.settings.animeSourcesOff, ["torrents", "local"]);
    await click(toggle("Online streaming"));
    assert.deepEqual(app.settings.settings.animeSourcesOff, ["torrents", "local"]);
    assert.match(page(), /One source has to stay on/);
  }));

test("a kind that can't work says so in Settings, with a button, and is quiet once it is off", () =>
  settingsPage({ torrentsDisabled: true }, true, async () => {
    assert.match(page(), /Torrents are switched off in Settings/);
    assert.ok(document.querySelector('[data-fix="torrents"]'));
    assert.ok(button("Open settings"));
    // The button is beside the switch, never inside it.
    assert.equal(document.querySelector('[role="switch"] [data-fix]'), null);
    await click(toggle("Torrent streaming"));
    assert.doesNotMatch(page(), /Torrents are switched off/);
  }));

test("what setup's question answered is what Settings shows, and torrents on again there play again", () => {
  const no = sourcesPatch({ ...open, animeSourcesOff: [], animeSourceStart: "torrents" } as never, {
    kinds: ["online", "local"],
  });
  return settingsPage(no, true, async () => {
    assert.equal(toggle("Torrent streaming")?.getAttribute("aria-checked"), "false");
    await click(toggle("Torrent streaming"));
    const now = app.settings.settings;
    assert.deepEqual(now.animeSourcesOff, []);
    assert.equal(now.torrentsDisabled, false);
    assert.deepEqual(sourcesNow(now).kinds, ["torrents", "online", "local"]);
  });
});

test("Settings has one place for it", async () => {
  const { readFileSync } = await import("node:fs");
  const nav = readFileSync(new URL("../src/views/settings/nav.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(nav, /Where Pier plays from/);
  assert.match(nav, /"setup question"/);
});

test("with the choice switched off its check stays where it is, but the anime panel leaves it out", async () => {
  await settingsPage({ animeSourceSwitch: false }, true, async () => {
    assert.equal(toggle("Torrent streaming"), undefined);
    await click(toggle("Choose the source on the page"));
    assert.ok(toggle("Torrent streaming"));
    await act(() => app.settings.update({ animeSourceSwitch: false }));
  });
  await settingsPage({ animeSourceSwitch: false }, false, async () => {
    assert.doesNotMatch(page(), /Where titles play from/);
  });
});

const film = { id: "tt9900002", type: "movie", name: "The Quiet Tide" };
const onPage = async (settings: object, el: () => React.ReactNode, body: () => Promise<void>) => {
  const { unmount } = await openFirstRun(settings, {}, { setup: el as never });
  try {
    await body();
  } finally {
    await unmount();
  }
};

test("a film has the row, and torrents that are off say so with the way to the setting", () =>
  onPage(
    { torrentsDisabled: true, animeSourceStart: "torrents" },
    () => <TitleSources film meta={film as never} />,
    async () => {
      for (const name of ["All", "Local library", "Torrent streaming", "Online streaming"])
        assert.ok(page().includes(name), name);
      assert.match(page(), /Torrents are switched off in Settings/);
      assert.ok(document.querySelector('[data-fix="torrents"]'));
    },
  ));

test("a series without any provider says that, and its own list stays", () => {
  const show = { id: "tt9900001", type: "series", name: "Lanterns" };
  const episodes = [1, 2].map((n) =>
    titleEpisode({ season: 1, episode: n, name: `Part ${n}` } as never, { airdate: "2020-01-01" }),
  );
  return onPage(
    {},
    () => (
      <TitleSources meta={show as never} season="1" episodes={episodes} next={{ episode: 2 }}>
        <p>the cards</p>
      </TitleSources>
    ),
    async () => {
      assert.match(page(), /No provider to stream from yet/);
      assert.ok(document.querySelector('[data-fix="providers"]'));
      assert.match(page(), /the cards/);
    },
  );
});
